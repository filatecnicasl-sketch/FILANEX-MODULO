import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import mongoose from "mongoose";
import { conexionTenant, conContexto } from "../src/models/tenant.js";
import { nifIdentificativo, normalizarNombreCliente, normalizarTelefonoCliente } from "../src/services/identidadCliente.js";
import { referenciasEntidad } from "../src/services/referenciasEntidad.js";

export async function cargarModelosDiagnostico() {
  const carpeta = new URL("../src/models/", import.meta.url);
  for (const archivo of await readdir(carpeta)) {
    if (archivo.endsWith(".js") && archivo !== "tenant.js") await import(new URL(archivo, carpeta).href);
  }
}

export async function diagnosticarIntegridadClientes(contexto, codigos = []) {
  assert.ok(contexto?.conn && contexto.dbName, "Falta un contexto explícito de empresa");
  return conContexto(contexto, async () => {
    const fichas = await contexto.conn.collection("clientes").find().sort({ codigo: 1, _id: 1 }).toArray();
    const grupos = new Map();
    const porIdentidad = new Map();
    for (const ficha of fichas) {
      const claves = [["nombre", normalizarNombreCliente(ficha.nombre)], ["nif", nifIdentificativo(ficha.nif)]];
      for (const [tipo, valor] of claves) {
        if (!valor) continue;
        const clave = `${tipo}:${valor}`;
        if (!grupos.has(clave)) grupos.set(clave, []);
        grupos.get(clave).push(ficha);
      }
    }
    const fiscalesGlobales = [...grupos].filter(([clave, grupo]) => clave.startsWith("nif:") && grupo.length > 1);
    const nombresGlobales = [...grupos].filter(([clave, grupo]) => clave.startsWith("nombre:") && grupo.filter(ficha => !ficha.confirmacionIdentidad?.motivo).length > 1);
    const identificadoresSustituidos = fichas.some(ficha => /^DEMO-/i.test(ficha.nif || ""));
    const coincidencias = [...grupos].filter(([, grupo]) => grupo.length > 1 && (!codigos.length || grupo.some(ficha => codigos.includes(String(ficha.codigo)))));
    const seleccionadas = fichas.filter(ficha => codigos.includes(String(ficha.codigo)) || coincidencias.some(([, grupo]) => grupo.some(otra => String(otra._id) === String(ficha._id))));
    for (const ficha of seleccionadas) {
      const referencias = await referenciasEntidad("Cliente", ficha._id);
      porIdentidad.set(String(ficha._id), {
        id: String(ficha._id), codigo: ficha.codigo, nombre: ficha.nombre, nif: ficha.nif || null,
        telefonos: [ficha.telefono, ficha.telefono2].map(normalizarTelefonoCliente).filter(Boolean),
        archivado: Boolean(ficha.archivado), consolidadoEn: ficha.consolidadoEn ? String(ficha.consolidadoEn) : null,
        huella: createHash("sha256").update(JSON.stringify(ficha)).digest("hex"), referencias,
        documentosFiscales: referencias.filter(referencia => /Factura|Albaran|RegistroVerifactu/.test(referencia.entidad)),
      });
    }
    const fiscal = fiscalesGlobales;
    const sinClave = fichas.filter(ficha => (nifIdentificativo(ficha.nif) && ficha.claveFiscal !== nifIdentificativo(ficha.nif)) || (!ficha.confirmacionIdentidad?.motivo && ficha.claveCoincidencia !== normalizarNombreCliente(ficha.nombre)));
    const hello = await contexto.conn.db.admin().command({ hello: 1 });
    return {
      fecha: new Date().toISOString(), dbName: contexto.dbName, soloLectura: true, totalFichas: fichas.length,
      transaccionesDisponibles: Boolean(hello.setName || hello.msg === "isdbgrid"),
      alcanceFiscal: identificadoresSustituidos ? "Identificadores fiscales sustituidos en esta copia: no permite concluir que los NIF reales carezcan de colisiones" : "Solo los identificadores presentes en esta base",
      preparacionIndices: { listasParaActivar: !identificadoresSustituidos && fiscal.length === 0 && nombresGlobales.length === 0 && sinClave.length === 0, gruposNifEnConflicto: fiscal.length, gruposNombreSinResolver: nombresGlobales.length, fichasPendientesNormalizacion: sinClave.length },
      grupos: coincidencias.map(([clave, grupo]) => ({ criterio: clave.split(":")[0], fichas: grupo.map(ficha => String(ficha.codigo)), decision: "REQUIERE_CONFIRMACION_DE_IDENTIDAD; no fusionar por este criterio solamente" })),
      fichas: [...porIdentidad.values()],
      limites: [
        "Este diagnóstico no escribe, no normaliza fichas ni crea índices.",
        "No se ha elegido una ficha principal ni confirmado identidades.",
        "Las coincidencias de nombre o teléfono no prueban una identidad común.",
        "Los documentos emitidos y sus datos fiscales no se modifican mediante una consolidación genérica.",
        "No se ejecuta una consolidación sin autorización por grupo y un mecanismo atómico reversible verificado.",
      ],
    };
  });
}

async function main() {
  const args = process.argv.slice(2);
  assert.ok(!args.some(arg => /aplicar|fusionar|escribir/.test(arg)), "Esta utilidad solo admite diagnóstico sin escrituras");
  const indice = args.indexOf("--db");
  const dbName = indice >= 0 ? args[indice + 1] : null;
  assert.ok(dbName && /^(?:filanex_test_[a-zA-Z0-9_]+|filanex_demomontiel_[a-zA-Z0-9_]+)$/.test(dbName), "Solo se permite una copia de pruebas o la demo aislada; nunca la base real");
  const codigos = args.filter((valor, posicion) => posicion !== indice && posicion !== indice + 1);
  await mongoose.connect(process.env.TEST_MONGODB_URI || "mongodb://127.0.0.1:27019/filanex_test_diagnostico", { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
  try {
    await cargarModelosDiagnostico();
    const contexto = { conn: conexionTenant(dbName), dbName, slug: "diagnostico-aislado" };
    console.log(JSON.stringify(await diagnosticarIntegridadClientes(contexto, codigos), null, 2));
  } finally { await mongoose.disconnect(); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
