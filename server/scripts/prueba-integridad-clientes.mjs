import assert from "node:assert/strict";
import { once } from "node:events";
import mongoose from "mongoose";
import express from "express";
import { conContexto, conexionTenant } from "../src/models/tenant.js";
import clientes from "../src/routes/clientes.js";
import taller from "../src/routes/taller.js";
import Cliente from "../src/models/Cliente.js";
import Vehiculo from "../src/models/Vehiculo.js";
import OrdenTrabajo from "../src/models/OrdenTrabajo.js";
import Cita from "../src/models/Cita.js";

const baseline = process.argv.includes("--antes");
const dbName = `filanex_test_integridad_${Date.now()}`;
await mongoose.connect(process.env.TEST_MONGODB_URI || "mongodb://127.0.0.1:27019/filanex_test_integridad", { serverSelectionTimeoutMS: 10000 });
const contexto = { conn: conexionTenant(dbName), slug: "test-integridad", dbName, usuario: "prueba-integridad" };
assert.ok(dbName.startsWith("filanex_test_"));
const origen = process.env.TEST_MONTIEL_DEMO_DB;
if (origen) {
  assert.match(origen, /^filanex_demomontiel_\d{8}t\d+z$/);
  const plataforma = mongoose.connection.client.db("filanex_plataforma");
  const demo = await plataforma.collection("tenants").findOne({ slug: "demomontiel", estado: "demo" });
  assert.equal(demo?.dbName, origen);
  assert.notEqual((await plataforma.collection("tenants").findOne({ slug: "montiel" }))?.dbName, origen);
  const fuente = mongoose.connection.client.db(origen);
  const empresa = await fuente.collection("empresas").findOne();
  assert.equal(empresa.correo.activo, false);
  assert.equal(empresa.correoEntrante.activo, false);
  assert.equal(empresa.verifactu.envioActivo, false);
  assert.ok(!empresa.certificado);
  for (const nombre of ["empresas", "clientes", "vehiculos", "ordentrabajos", "citas", "valoracions", "prestamocortesias", "presupuestos", "albaranventas", "facturaventas", "contadors"]) {
    const documentos = await fuente.collection(nombre).find().toArray();
    if (documentos.length) await contexto.conn.collection(nombre).insertMany(documentos);
  }
} else {
  await contexto.conn.collection("empresas").insertOne({ nombre: "Prueba aislada", modulos: ["taller"] });
}
const app = express();
app.use(express.json());
app.use((req, res, next) => conContexto(contexto, next));
app.use("/clientes", clientes);
app.use("/taller", taller);
app.use((error, req, res, next) => res.status(error.status || (error.code === 11000 ? 409 : 500)).json({ error: error.message, codigo: error.codigo, candidatos: error.candidatos }));
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
async function pedir(ruta, method = "GET", body) {
  const response = await fetch(base + ruta, { method, headers: { "Content-Type": "application/json" }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  return { status: response.status, body: await response.json() };
}
const pruebas = [];
async function comprobar(nombre, accion) {
  try { await accion(); pruebas.push({ nombre, correcto: true }); }
  catch (error) { pruebas.push({ nombre, correcto: false, error: error.message }); }
}
try {
  await conContexto(contexto, async () => {
    for (const modelo of [Cliente, Vehiculo, OrdenTrabajo, Cita]) await modelo.init();
    if (!baseline) await Cliente.createIndexes();
  });
  if (origen) {
    const ids = await contexto.conn.collection("clientes").find({ codigo: { $in: ["4053", "4063", "4047", "4051", "4193"] } }, { projection: { codigo: 1, nombre: 1 } }).toArray();
    const distribucion = [];
    for (const cliente of ids) distribucion.push({ codigo: cliente.codigo, nombre: cliente.nombre, vehiculos: await contexto.conn.collection("vehiculos").countDocuments({ cliente: cliente._id }), citas: await contexto.conn.collection("citas").countDocuments({ cliente: cliente._id }), ordenes: await contexto.conn.collection("ordentrabajos").countDocuments({ cliente: cliente._id }) });
    console.log(JSON.stringify({ copiaOperativa: origen, distribucion }));
  }
  const alta = await pedir("/clientes/rapido", "POST", { nombre: "PRUEBA IDENTIDAD DEMO", telefono: "600 111 222" });
  assert.equal(alta.status, 201);
  const cliente = alta.body;
  const otro = (await pedir("/clientes/rapido", "POST", { nombre: "OTRO CLIENTE PRUEBA", telefono: "699888777" })).body;
  await comprobar("NIF añadido no permite duplicar nombre y teléfono de ficha provisional", async () => {
    const response = await pedir("/clientes/rapido", "POST", { nombre: cliente.nombre, telefono: "600111222", nif: "12345678Z" });
    assert.equal(response.status, 409);
  });
  await comprobar("Homónimo sin teléfono no selecciona automáticamente otra persona", async () => {
    const response = await pedir("/clientes/rapido", "POST", { nombre: cliente.nombre });
    assert.equal(response.status, 409);
  });
  const vehiculo = (await pedir("/taller/vehiculos", "POST", { matricula: "9998-ZZZ", cliente: cliente._id })).body;
  await comprobar("Cita con otro cliente advierte antes de guardar", async () => {
    const response = await pedir("/taller/citas", "POST", { fecha: "2026-12-01", hora: "09:00", matricula: vehiculo.matricula, cliente: otro._id });
    assert.equal(response.status, 409);
  });
  await comprobar("Recepción no cambia el titular sin confirmación", async () => {
    const response = await pedir("/taller/recepcion", "POST", { matricula: vehiculo.matricula, clienteId: otro._id });
    assert.equal(response.status, 409);
    assert.equal(String((await contexto.conn.collection("vehiculos").findOne({ _id: new mongoose.Types.ObjectId(vehiculo._id) })).cliente), cliente._id);
  });
  if (!baseline) {
    await comprobar("Homónimos distintos requieren justificación y conservan ambas fichas", async () => {
      const response = await pedir("/clientes/rapido", "POST", { nombre: cliente.nombre, telefono: "611333444", confirmacionIdentidad: { motivo: "Persona distinta contrastada en la prueba aislada" } });
      assert.equal(response.status, 201, JSON.stringify(response.body));
      assert.notEqual(response.body._id, cliente._id);
      assert.equal(response.body.confirmacionIdentidad.motivo, "Persona distinta contrastada en la prueba aislada");
    });
    await comprobar("El teléfono compartido no confunde nombres distintos", async () => {
      assert.equal((await pedir("/clientes/rapido", "POST", { nombre: "PERSONA CON OTRO NOMBRE", telefono: "600111222" })).status, 201);
    });
    await comprobar("Nombre abreviado y teléfono normalizado generan aviso", async () => {
      const original = await pedir("/clientes/rapido", "POST", { nombre: "JUAN JOSE MARTINEZ CASTELLANO PRUEBA", telefono: "+34 622 444 555" });
      assert.equal(original.status, 201);
      assert.equal((await pedir("/clientes/rapido", "POST", { nombre: "JUAN MARTINEZ CASTELLANO PRUEBA", telefono: "622444555" })).status, 409);
    });
    await comprobar("Alta simultánea: una identidad y códigos no repetidos", async () => {
      const respuestas = await Promise.all(Array.from({ length: 12 }, () => pedir("/clientes/rapido", "POST", { nombre: "CONCURRENCIA IDENTIDAD CONTROLADA", nif: "12345678Z", telefono: "644555666" })));
      assert.equal(respuestas.filter(respuesta => respuesta.status === 201).length, 1, JSON.stringify(respuestas));
      assert.ok(respuestas.every(respuesta => [201, 409].includes(respuesta.status)));
      const distintas = await Promise.all(Array.from({ length: 12 }, (_, indice) => pedir("/clientes/rapido", "POST", { nombre: `FICHA CONCURRENTE ${indice}` })));
      assert.ok(distintas.every(respuesta => respuesta.status === 201), JSON.stringify(distintas));
      assert.equal(new Set(distintas.map(respuesta => respuesta.body.codigo)).size, 12);
    });
    await comprobar("NIF con separadores no abre una segunda ficha", async () => {
      assert.equal((await pedir("/clientes/rapido", "POST", { nombre: "NOMBRE FISCAL DIFERENTE", nif: "12.345.678-Z" })).status, 409);
    });
    await comprobar("Alta normal y edición conservan los candidatos del NIF existente", async () => {
      const existente = await pedir("/clientes", "POST", { nombre: "FICHA FISCAL PREVIA", nif: "34567890V" });
      assert.equal(existente.status, 201, JSON.stringify(existente.body));
      const altaDuplicada = await pedir("/clientes", "POST", { nombre: "IDENTIDAD FISCAL REPETIDA", nif: "34.567.890-v" });
      assert.equal(altaDuplicada.status, 409); assert.equal(altaDuplicada.body.codigo, "CONFLICTO_NIF");
      assert.equal(altaDuplicada.body.candidatos[0]._id, existente.body._id);
      const filtroOtro = { _id: new mongoose.Types.ObjectId(otro._id) };
      const nifAnterior = (await contexto.conn.collection("clientes").findOne(filtroOtro)).nif;
      const edicion = await pedir(`/clientes/${otro._id}`, "PUT", { nif: "34567890V" });
      assert.equal(edicion.status, 409); assert.equal(edicion.body.codigo, "CONFLICTO_NIF");
      assert.equal((await contexto.conn.collection("clientes").findOne(filtroOtro)).nif, nifAnterior);
    });
    await comprobar("Archivo de cita conserva historial y desaparece de la agenda habitual", async () => {
      const cita = await pedir("/taller/citas", "POST", { fecha: "2026-12-02", hora: "10:00", cliente: cliente._id, vehiculo: vehiculo._id, matricula: vehiculo.matricula });
      assert.equal(cita.status, 201, JSON.stringify(cita.body));
      const archivo = await pedir(`/taller/citas/${cita.body._id}`, "DELETE");
      assert.equal(archivo.status, 200); assert.equal(archivo.body.archivado, true);
      assert.equal((await contexto.conn.collection("citas").findOne({ _id: new mongoose.Types.ObjectId(cita.body._id) })).archivado, true);
      const agenda = await pedir("/taller/citas");
      assert.ok(!agenda.body.some(ficha => ficha._id === cita.body._id));
      const historial = await pedir(`/taller/citas?matricula=${vehiculo.matricula}`);
      assert.ok(historial.body.some(ficha => ficha._id === cita.body._id));
    });
    await comprobar("Cambio de titular explícito conserva el cliente de la orden histórica", async () => {
      const orden = await pedir("/taller/ordenes", "POST", { vehiculo: vehiculo._id, cliente: cliente._id, matricula: vehiculo.matricula, motivo: "Histórico antes de cambiar titular" });
      assert.equal(orden.status, 201, JSON.stringify(orden.body));
      assert.equal((await pedir(`/taller/vehiculos/${vehiculo._id}`, "PUT", { cliente: otro._id })).status, 409);
      const cambio = await pedir(`/taller/vehiculos/${vehiculo._id}/cambio-titular`, "POST", { clienteAnterior: cliente._id, cliente: otro._id, tipo: "cambio_titular", motivo: "Cambio contrastado solo para prueba" });
      assert.equal(cambio.status, 200, JSON.stringify(cambio.body));
      assert.equal(cambio.body.titularidades.length, 1);
      assert.equal(String((await contexto.conn.collection("ordentrabajos").findOne({ _id: new mongoose.Types.ObjectId(orden.body._id) })).cliente), cliente._id);
      assert.equal((await pedir(`/taller/vehiculos/${vehiculo._id}/cambio-titular`, "POST", { clienteAnterior: cliente._id, cliente: otro._id, tipo: "correccion", motivo: "Cambio con una ficha desactualizada" })).status, 409);
      assert.equal((await pedir(`/taller/vehiculos/${vehiculo._id}/historial`)).body.length, 1);
    });
    await comprobar("Valoración archivada conserva sus datos y vínculos", async () => {
      const valoracion = await pedir("/taller/valoraciones", "POST", { matricula: vehiculo.matricula, lineas: [{ descripcion: "Partida de prueba", importe: 20 }] });
      assert.equal(valoracion.status, 201, JSON.stringify(valoracion.body));
      const archivo = await pedir(`/taller/valoraciones/${valoracion.body._id}`, "DELETE");
      assert.equal(archivo.status, 200); assert.equal(archivo.body.archivado, true);
      const persistida = await contexto.conn.collection("valoracions").findOne({ _id: new mongoose.Types.ObjectId(valoracion.body._id) });
      assert.equal(persistida.archivado, true); assert.equal(persistida.lineas[0].importe, 20);
      assert.ok(!(await pedir("/taller/valoraciones")).body.some(ficha => ficha._id === valoracion.body._id));
      assert.ok((await pedir(`/taller/valoraciones?matricula=${vehiculo.matricula}`)).body.some(ficha => ficha._id === valoracion.body._id));
    });
    await comprobar("Misma identidad permitida en otra empresa; IDs cruzados rechazados", async () => {
      const otroNombre = `${dbName}_otro`;
      assert.ok(otroNombre.startsWith("filanex_test_"));
      const segundoContexto = { conn: conexionTenant(otroNombre), dbName: otroNombre, slug: "test-otra-empresa" };
      try {
        const ficha = await conContexto(segundoContexto, async () => {
          await assert.rejects(Cliente.create({ nombre: "SIN PREPARAR", nif: "87654321X" }), error => error.codigo === "IDENTIDAD_NO_PREPARADA");
          const previos = await segundoContexto.conn.collection("clientes").indexes();
          assert.ok(!previos.some(indice => indice.key.claveFiscal || indice.key.claveCoincidencia));
          await Cliente.createIndexes();
          return Cliente.create({ nombre: cliente.nombre, nif: "12345678Z", telefono: "600111222" });
        });
        assert.ok(ficha._id);
        assert.equal((await pedir("/taller/vehiculos", "POST", { matricula: "8877ZZZ", cliente: String(ficha._id) })).status, 400);
        await assert.rejects(conContexto(contexto, () => Cliente.deleteOne({ _id: otro._id })), /eliminación física/);
      } finally { await segundoContexto.conn.dropDatabase(); }
    });
    await comprobar("Archivo y creación simultáneos nunca eliminan la ficha referenciada", async () => {
      const ficha = (await pedir("/clientes/rapido", "POST", { nombre: "CARRERA ARCHIVO Y ALTA" })).body;
      const respuestas = await Promise.all([pedir(`/clientes/${ficha._id}`, "DELETE"), pedir("/taller/vehiculos", "POST", { matricula: "6677ZZZ", cliente: ficha._id })]);
      assert.equal(respuestas[0].status, 200);
      assert.ok([201, 409].includes(respuestas[1].status), JSON.stringify(respuestas));
      assert.equal(await contexto.conn.collection("clientes").countDocuments({ _id: new mongoose.Types.ObjectId(ficha._id) }), 1);
    });
  }
  await comprobar("Borrado de cliente conserva las fichas de sus vehículos", async () => {
    await pedir(`/clientes/${cliente._id}`, "DELETE");
    assert.equal(await contexto.conn.collection("vehiculos").countDocuments({ _id: new mongoose.Types.ObjectId(vehiculo._id) }), 1);
    assert.equal(await contexto.conn.collection("clientes").countDocuments({ _id: new mongoose.Types.ObjectId(cliente._id) }), 1);
  });
  console.log(JSON.stringify({ fase: baseline ? "ANTES" : "DESPUES", dbName, origen: origen || "datos controlados", pruebas }, null, 2));
  if (baseline) assert.ok(pruebas.some(prueba => !prueba.correcto), "La reproducción debe acreditar al menos un fallo anterior");
  else assert.ok(pruebas.every(prueba => prueba.correcto), "Hay protecciones sin superar");
} finally {
  assert.ok(contexto.dbName.startsWith("filanex_test_"));
  await contexto.conn.dropDatabase();
  await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
}
