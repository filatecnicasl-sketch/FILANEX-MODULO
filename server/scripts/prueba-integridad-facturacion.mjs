import assert from "node:assert/strict";
import { once } from "node:events";
import { spawnSync } from "node:child_process";
import express from "express";
import mongoose from "mongoose";
import clientesRouter from "../src/routes/clientes.js";
import facturasRouter from "../src/routes/facturas-venta.js";
import albaranesRouter from "../src/routes/albaranes-venta.js";
import tpvRouter from "../src/routes/tpv.js";
import { conContexto } from "../src/models/tenant.js";
import Cliente from "../src/models/Cliente.js";
import FacturaVenta from "../src/models/FacturaVenta.js";
import Empresa from "../src/models/Empresa.js";
import { datosParaPdf } from "../src/services/documentoPdfData.js";
import { generarPdfFactura } from "../src/services/factura-pdf.js";

const uri = process.env.TEST_MONGODB_URI;
if (uri !== "mongodb://127.0.0.1:46517") throw new Error("Esta prueba solo admite el Mongo temporal creado para esta ejecución");
await mongoose.connect(`${uri}/filanex_test_facturacion_plataforma`, { serverSelectionTimeoutMS: 5000 });
const opcionesMongo = await mongoose.connection.db.admin().command({ getCmdLineOpts: 1 });
if (opcionesMongo.parsed?.storage?.dbPath !== "/tmp/filanex-test-facturacion-SJ18mo/data") throw new Error("La instancia Mongo no coincide con la base temporal aislada");
const dbsIniciales = (await mongoose.connection.db.admin().listDatabases()).databases.map(db => db.name).filter(name => !["admin", "config", "local"].includes(name));
if (dbsIniciales.some(name => !["filanex_test_facturacion_plataforma", "filanex_test_facturacion_uno", "filanex_test_facturacion_dos"].includes(name))) throw new Error(`El Mongo contiene bases ajenas a esta prueba: ${dbsIniciales.join(", ")}`);
for (const nombre of dbsIniciales) await mongoose.connection.client.db(nombre).dropDatabase();
const conexiones = {
  uno: mongoose.connection.useDb("filanex_test_facturacion_uno", { useCache: true }),
  dos: mongoose.connection.useDb("filanex_test_facturacion_dos", { useCache: true }),
};
const contexto = tenant => ({ conn: conexiones[tenant], dbName: conexiones[tenant].name, slug: `test_${tenant}` });
const app = express();
app.use(express.json());
app.use((req, res, next) => {
  const tenant = req.get("X-Test-Tenant");
  if (!conexiones[tenant]) return res.status(403).json({ error: "Tenant de prueba inválido" });
  return conContexto(contexto(tenant), next);
});
app.use("/clientes", clientesRouter);
app.use("/facturas", facturasRouter);
app.use("/albaranes", albaranesRouter);
app.use("/tpv", tpvRouter);
app.use((error, req, res, next) => res.status(error.status || 500).json({ error: error.message }));
const servidor = app.listen(0, "127.0.0.1");
await once(servidor, "listening");
const url = `http://127.0.0.1:${servidor.address().port}`;
const pedir = async (tenant, metodo, ruta, cuerpo) => {
  const respuesta = await fetch(`${url}${ruta}`, {
    method: metodo,
    headers: { "X-Test-Tenant": tenant, ...(cuerpo ? { "Content-Type": "application/json" } : {}) },
    ...(cuerpo ? { body: JSON.stringify(cuerpo) } : {}),
  });
  const datos = await respuesta.json();
  return { estado: respuesta.status, datos };
};
const comprobar = (resultado, esperado) => assert.equal(resultado.estado, esperado, JSON.stringify(resultado.datos));
const crearFixture = async (tenant, id, nombre, nif) => conexiones[tenant].collection("clientes").insertOne({ _id: id, nombre, nif, direccion: { calle: "Calle de prueba 1", cp: "11100", ciudad: "Prueba", provincia: "Cádiz" } });
const lineas = [{ descripcion: "Servicio de prueba", cantidad: 1, precioUnitario: 100, iva: 21 }];
try {
  for (const tenant of Object.keys(conexiones)) {
    await conexiones[tenant].collection("clientes").createIndex({ claveFiscal: 1 }, { unique: true, sparse: true });
    await conexiones[tenant].collection("clientes").createIndex({ claveCoincidencia: 1 }, { unique: true, sparse: true });
    await conContexto(contexto(tenant), () => Empresa.create({ nombre: `Empresa de prueba ${tenant}`, nif: "12345678Z", modulos: ["tpv"], verifactu: { envioActivo: false } }));
  }
  const compartido = new mongoose.Types.ObjectId();
  const sinNif = new mongoose.Types.ObjectId();
  const libre = new mongoose.Types.ObjectId();
  const historico = new mongoose.Types.ObjectId();
  await crearFixture("uno", compartido, "Cliente original", "12345678Z");
  await crearFixture("dos", compartido, "Cliente de otro tenant", "87654321X");
  await crearFixture("uno", sinNif, "Cliente sin identificacion", "SIN NIF 1");
  await crearFixture("uno", libre, "Cliente sin documentos", "11111111H");
  await crearFixture("uno", historico, "Cliente historico", "22222222J");
  const facturaHistorica = new mongoose.Types.ObjectId();
  await conexiones.uno.collection("facturaventas").insertOne({ _id: facturaHistorica, cliente: historico, estado: "emitida", serieNumero: "HIST-1", verifactu: { estadoEnvio: "historica" }, lineas, fechaExpedicion: new Date() });
  comprobar(await pedir("uno", "DELETE", `/clientes/${historico}`), 409);
  assert.ok(await conexiones.uno.collection("clientes").findOne({ _id: historico, archivado: { $ne: true } }));
  comprobar(await pedir("uno", "DELETE", `/clientes/${libre}`), 200);
  assert.equal((await conexiones.uno.collection("clientes").findOne({ _id: libre })).archivado, true);
  await assert.rejects(() => conContexto(contexto("uno"), () => Cliente.deleteOne({ _id: libre })), /eliminación física/i);

  const invalida = await pedir("uno", "POST", "/facturas", { cliente: String(sinNif), lineas, estado: "emitida", tipoFactura: "F2" });
  comprobar(invalida, 201);
  assert.equal(invalida.datos.estado, "borrador");
  assert.equal(invalida.datos.tipoFactura, "F1");
  comprobar(await pedir("uno", "POST", `/facturas/${invalida.datos._id}/emitir`), 409);
  assert.equal((await conexiones.uno.collection("facturaventas").findOne({ _id: new mongoose.Types.ObjectId(invalida.datos._id) })).emisionEnCurso, undefined);
  assert.equal(await conexiones.uno.collection("registrofacturacions").countDocuments(), 0);

  const nueva = await pedir("uno", "POST", "/facturas", { cliente: String(compartido), lineas });
  comprobar(nueva, 201);
  const emitida = await pedir("uno", "POST", `/facturas/${nueva.datos._id}/emitir`);
  comprobar(emitida, 200);
  assert.equal(emitida.datos.clienteFiscal.nombre, "Cliente original");
  assert.equal(emitida.datos.clienteFiscal.nif, "12345678Z");
  assert.equal(emitida.datos.verifactu.estadoEnvio, "no_remitido");
  comprobar(await pedir("uno", "DELETE", `/clientes/${compartido}`), 409);
  const actualizado = await pedir("uno", "PUT", `/clientes/${compartido}`, { nombre: "Cliente modificado" });
  comprobar(actualizado, 200);
  const datos = await conContexto(contexto("uno"), () => datosParaPdf("factura-venta", nueva.datos._id));
  assert.equal(datos.formData["cliente.nombre"], "Cliente original");
  assert.equal(datos.formData["cliente.nif"], "12345678Z");
  assert.match(datos.formData["cliente.direccion"], /Calle de prueba 1/);
  const listado = await pedir("uno", "GET", "/facturas");
  comprobar(listado, 200);
  assert.equal(listado.datos.find(factura => factura._id === nueva.datos._id).cliente.nombre, "Cliente original");
  const facturaPdf = await conContexto(contexto("uno"), () => FacturaVenta.findById(nueva.datos._id).populate("cliente").lean());
  const empresaPdf = await conContexto(contexto("uno"), () => Empresa.findOne().lean());
  const pdf = await generarPdfFactura({ empresa: empresaPdf, factura: facturaPdf, cliente: facturaPdf.cliente });
  const texto = spawnSync("pdftotext", ["-", "-"], { input: pdf, encoding: "utf8" });
  assert.equal(texto.status, 0, texto.stderr);
  assert.match(texto.stdout, /Cliente original/);
  assert.doesNotMatch(texto.stdout, /Cliente modificado/);
  const rectificativa = await pedir("uno", "POST", `/facturas/${nueva.datos._id}/rectificativa`);
  comprobar(rectificativa, 201);
  assert.equal(rectificativa.datos.clienteFiscal.nombre, "Cliente original");
  assert.equal(rectificativa.datos.clienteFiscal.nif, "12345678Z");

  comprobar(await pedir("dos", "DELETE", `/clientes/${compartido}`), 200);
  assert.equal((await conexiones.dos.collection("clientes").findOne({ _id: compartido })).archivado, true);
  assert.notEqual((await conexiones.uno.collection("clientes").findOne({ _id: compartido })).archivado, true);
  assert.equal(await conexiones.dos.collection("facturaventas").countDocuments(), 0);

  const concurrente = new mongoose.Types.ObjectId();
  await crearFixture("uno", concurrente, "Cliente concurrente", "33333333P");
  await Promise.all([
    pedir("uno", "DELETE", `/clientes/${concurrente}`),
    conexiones.uno.collection("facturaventas").insertOne({ cliente: concurrente, estado: "borrador", lineas }),
  ]);
  assert.ok(await conexiones.uno.collection("clientes").findOne({ _id: concurrente }));
  assert.equal(await conexiones.uno.collection("facturaventas").countDocuments({ cliente: concurrente }), 1);

  const albaran = new mongoose.Types.ObjectId();
  await conexiones.uno.collection("albaranventas").insertOne({ _id: albaran, cliente: compartido, estado: "pendiente", serieNumero: "ALB-1", lineas, empresa: empresaPdf._id });
  const desdeAlbaran = await pedir("uno", "POST", "/albaranes/facturar", { ids: [String(albaran)] });
  comprobar(desdeAlbaran, 201);
  const emitidaAlbaran = await pedir("uno", "POST", `/facturas/${desdeAlbaran.datos._id}/emitir`);
  comprobar(emitidaAlbaran, 200);
  assert.equal(emitidaAlbaran.datos.clienteFiscal.nombre, "Cliente modificado");
  await conexiones.uno.collection("clientes").insertOne({ nombre: "Consumidor final", nif: "MOSTRADOR", mostrador: true });
  await conexiones.uno.collection("cajasesions").insertOne({ estado: "abierta", apertura: { fecha: new Date(), fondo: 0 } });
  const ticket = await pedir("uno", "POST", "/tpv/cobrar", { lineas, metodoCobro: "efectivo" });
  comprobar(ticket, 201);
  assert.equal(ticket.datos.ticket.tipoFactura, "F2");

  console.log("Prueba aislada correcta: histórico, archivo, NIF, emisión, rectificativa, PDF, albarán, TPV, concurrencia y separación de tenants; sin envíos externos.");
} finally {
  await new Promise(resolve => servidor.close(resolve));
  await mongoose.disconnect();
}
