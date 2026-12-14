import assert from "node:assert/strict";
import { once } from "node:events";
import mongoose from "mongoose";
import express from "express";
import clientes from "../src/routes/clientes.js";
import Cliente from "../src/models/Cliente.js";
import { conContexto, conexionTenant } from "../src/models/tenant.js";

const dbName = `filanex_test_duplicidad_${Date.now()}`;
const contexto = { conn: conexionTenant(dbName), dbName, slug: "test-duplicidad" };
await mongoose.connect(process.env.TEST_MONGODB_URI || "mongodb://127.0.0.1:27019/filanex_test_duplicidad", { serverSelectionTimeoutMS: 10000 });
const app = express();
app.use(express.json());
app.use((req, res, next) => conContexto(contexto, next));
app.use("/clientes", clientes);
app.use((error, req, res, next) => res.status(error.status || (error.code === 11000 ? 409 : 500)).json({ error: error.message, codigo: error.codigo, candidatos: error.candidatos }));
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
const pruebas = [];
async function pedir(body, ruta = "/clientes/rapido", method = "POST") {
  const response = await fetch(base + ruta, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}
async function comprobar(nombre, accion) {
  try { await accion(); pruebas.push({ nombre, correcto: true }); }
  catch (error) { pruebas.push({ nombre, correcto: false, error: error.message }); }
}
const confirmacionIdentidad = { motivo: "Identidad distinta contrastada en prueba aislada" };
try {
  await conContexto(contexto, () => Cliente.createIndexes());
  await comprobar("Una justificación no repite nombre y teléfono de una ficha provisional", async () => {
    assert.equal((await pedir({ nombre: "IDENTIDAD EXACTA", telefono: "+34 611 222 333" })).status, 201);
    const respuesta = await pedir({ nombre: "identidad exacta", telefono2: "0034 611222333", confirmacionIdentidad });
    assert.equal(respuesta.status, 409, JSON.stringify(respuesta));
    assert.equal(respuesta.body.codigo, "IDENTIDAD_INSUFICIENTE");
  });
  await comprobar("Una justificación sin datos diferenciadores no repite un nombre sin contacto", async () => {
    assert.equal((await pedir({ nombre: "HOMONIMO SIN CONTACTO" })).status, 201);
    assert.equal((await pedir({ nombre: "HOMONIMO SIN CONTACTO", confirmacionIdentidad })).status, 409);
  });
  await comprobar("Homónimos con contacto distinto pueden guardarse con justificación", async () => {
    assert.equal((await pedir({ nombre: "HOMONIMO CONTRASTADO", telefono: "622111222" })).status, 201);
    const segunda = await pedir({ nombre: "HOMONIMO CONTRASTADO", telefono: "633111222", confirmacionIdentidad });
    assert.equal(segunda.status, 201, JSON.stringify(segunda));
    assert.ok(segunda.body.confirmacionIdentidad.huella);
  });
  await comprobar("Homónimos con NIF válidos diferentes y teléfono familiar compartido se distinguen", async () => {
    assert.equal((await pedir({ nombre: "HOMONIMO FISCAL", telefono: "622333444", nif: "12345678Z" })).status, 201);
    assert.equal((await pedir({ nombre: "HOMONIMO FISCAL", telefono: "622333444", nif: "87654321X", confirmacionIdentidad })).status, 201);
  });
  await comprobar("La misma excepción provisional simultánea solo crea una ficha", async () => {
    assert.equal((await pedir({ nombre: "EXCEPCION CONCURRENTE", telefono: "644111222" })).status, 201);
    const respuestas = await Promise.all(Array.from({ length: 10 }, () => pedir({ nombre: "EXCEPCION CONCURRENTE", telefono: "655111222", confirmacionIdentidad })));
    assert.equal(respuestas.filter(respuesta => respuesta.status === 201).length, 1, JSON.stringify(respuestas));
    assert.ok(respuestas.every(respuesta => [201, 409].includes(respuesta.status)));
  });
  await comprobar("El NIF de una ficha archivada también bloquea el alta", async () => {
    const original = await pedir({ nombre: "FISCAL ARCHIVADA", nif: "34567890V" });
    assert.equal(original.status, 201);
    assert.equal((await pedir({}, `/clientes/${original.body._id}`, "DELETE")).status, 200);
    const duplicada = await pedir({ nombre: "OTRO NOMBRE", nif: "34.567.890-V", confirmacionIdentidad });
    assert.equal(duplicada.status, 409);
    assert.equal(duplicada.body.candidatos[0].archivado, true);
  });
  await comprobar("Importar de nuevo el mismo Excel no duplica clientes provisionales", async () => {
    const form = () => {
      const datos = new FormData();
      datos.append("excel", new Blob(["nombre;telefono\nCLIENTE IMPORTADO;666777888\n"], { type: "text/csv" }), "clientes.csv");
      return datos;
    };
    const primera = await (await fetch(base + "/clientes/importar-excel", { method: "POST", body: form() })).json();
    const segunda = await (await fetch(base + "/clientes/importar-excel", { method: "POST", body: form() })).json();
    assert.equal(primera.creados, 1, JSON.stringify(primera));
    assert.equal(segunda.creados, 0, JSON.stringify(segunda));
    assert.equal(await contexto.conn.collection("clientes").countDocuments({ nombre: "CLIENTE IMPORTADO" }), 1);
  });
  await comprobar("La edición no reutiliza una justificación para duplicar otra ficha", async () => {
    const original = await pedir({ nombre: "EDITAR EXCEPCION", telefono: "677111222" });
    const segunda = await pedir({ nombre: "EDITAR EXCEPCION", telefono: "688111222", confirmacionIdentidad });
    assert.equal(segunda.status, 201);
    const intento = await pedir({ telefono: original.body.telefono, confirmacionIdentidad }, `/clientes/${segunda.body._id}`, "PUT");
    assert.equal(intento.status, 409);
    assert.equal((await contexto.conn.collection("clientes").findOne({ _id: new mongoose.Types.ObjectId(segunda.body._id) })).telefono, "688111222");
  });
  console.log(JSON.stringify({ dbName, pruebas }, null, 2));
  assert.ok(pruebas.every(prueba => prueba.correcto), "Hay vías de duplicación sin cerrar");
} finally {
  assert.match(dbName, /^filanex_test_/);
  await contexto.conn.dropDatabase();
  await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
}
