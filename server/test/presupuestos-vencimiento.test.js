import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import express from "express";
import { conexionTenant, conContexto } from "../src/models/tenant.js";
import "../src/models/Cliente.js";
import presupuestos from "../src/routes/presupuestos.js";
import albaranes from "../src/routes/albaranes-venta.js";
import FacturaVenta from "../src/models/FacturaVenta.js";
import AlbaranVenta from "../src/models/AlbaranVenta.js";

const uri = process.env.TEST_MONGODB_URI;

test("presupuesto a factura respeta el método de pago de cada empresa", { skip: !uri }, async () => {
  const url = new URL(uri);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.port, "27019");
  assert.equal(url.username, "");
  assert.equal(url.password, "");
  const sufijo = randomUUID().replaceAll("-", "");
  const nombres = [`filanex_test_presupuestos_a_${sufijo}`, `filanex_test_presupuestos_b_${sufijo}`];
  let servidor;
  let basesPropias = false;
  try {
    await mongoose.connect("mongodb://127.0.0.1:27019/filanex_test_presupuestos_plataforma", { serverSelectionTimeoutMS: 3000 });
    const existentes = await mongoose.connection.db.admin().listDatabases({ nameOnly: true });
    assert.ok(nombres.every((nombre) => !existentes.databases.some((base) => base.name === nombre)));
    basesPropias = true;
    const contextos = nombres.map((nombre, indice) => ({ conn: conexionTenant(nombre), slug: `prueba-presupuestos-${indice}-${sufijo}`, dbName: nombre }));
    const ids = [];
    const clientes = [];
    for (const [indice, contexto] of contextos.entries()) {
      const metodosPago = indice === 0 ? [{ nombre: "Efectivo", defecto: true, plazos: [] }] : [{ nombre: "Aplazado", defecto: true, plazos: [30, 60, 90] }];
      const empresa = await contexto.conn.collection("empresas").insertOne({ nombre: "Empresa de prueba", metodosPago });
      const cliente = await contexto.conn.collection("clientes").insertOne({ nombre: "Cliente de prueba" });
      clientes.push(cliente.insertedId);
      const presupuesto = await contexto.conn.collection("presupuestos").insertOne({ empresa: empresa.insertedId, cliente: cliente.insertedId, estado: "aceptado", lineas: [{ descripcion: "Armario", cantidad: 1, precioUnitario: 100.01, iva: 0 }], baseImponible: 100.01, cuotaIva: 0, total: 100.01 });
      ids.push(presupuesto.insertedId);
    }
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => conContexto(contextos[req.get("X-Test-Tenant") === "b" ? 1 : 0], next));
    app.use("/api/presupuestos", presupuestos);
    app.use("/api/albaranes-venta", albaranes);
    app.use((error, req, res, next) => res.status(error.status || 500).json({ error: error.message }));
    servidor = await new Promise((resolver) => { const instancia = app.listen(0, "127.0.0.1", () => resolver(instancia)); });
    const base = `http://127.0.0.1:${servidor.address().port}/api/presupuestos`;
    const convertir = (id, tenant) => fetch(`${base}/${id}/facturar`, { method: "POST", headers: { "X-Test-Tenant": tenant } });
    const ajena = await convertir(ids[0], "b");
    assert.equal(ajena.status, 404);
    const contado = await convertir(ids[0], "a");
    assert.equal(contado.status, 201);
    const facturaContado = await contado.json();
    assert.equal(facturaContado.metodoPago, "Efectivo");
    assert.equal(facturaContado.vencimiento, facturaContado.fechaExpedicion);
    assert.deepEqual(facturaContado.plazos, []);
    const aplazado = await convertir(ids[1], "b");
    assert.equal(aplazado.status, 201);
    const facturaAplazada = await aplazado.json();
    assert.equal(facturaAplazada.metodoPago, "Aplazado");
    assert.deepEqual(facturaAplazada.plazos.map((plazo) => plazo.importe), [33.33, 33.33, 33.35]);
    assert.deepEqual(facturaAplazada.plazos.map((plazo) => (Date.parse(plazo.fecha) - Date.parse(facturaAplazada.fechaExpedicion)) / 86400000), [30, 60, 90]);
    assert.equal(facturaAplazada.vencimiento, facturaAplazada.plazos[2].fecha);
    assert.equal((await convertir(ids[1], "b")).status, 409);

    const crearPresupuesto = async () => {
      const respuesta = await fetch(base, { method: "POST", headers: { "Content-Type": "application/json", "X-Test-Tenant": "a" }, body: JSON.stringify({ cliente: clientes[0], lineas: [{ descripcion: "Trabajo simultáneo", cantidad: 1, precioUnitario: 100, iva: 21 }] }) });
      assert.equal(respuesta.status, 201);
      return (await respuesta.json())._id;
    };
    const editable = await crearPresupuesto();
    const respuestaEditada = await fetch(`${base}/${editable}`, { method: "PUT", headers: { "Content-Type": "application/json", "X-Test-Tenant": "a" }, body: JSON.stringify({ cliente: clientes[0], lineas: [{ descripcion: "Armario actualizado", cantidad: 2, precioUnitario: 50, iva: 21 }], notas: "Actualizado" }) });
    assert.equal(respuestaEditada.status, 200);
    assert.equal((await respuestaEditada.json()).total, 121);
    const simultaneas = await Promise.all(Array.from({ length: 8 }, async () => {
      const id = await crearPresupuesto();
      const respuestas = await Promise.all(Array.from({ length: 8 }, () => convertir(id, "a")));
      assert.equal(respuestas.filter((respuesta) => respuesta.status === 201).length, 1);
      assert.ok(respuestas.filter((respuesta) => respuesta.status !== 201).every((respuesta) => respuesta.status === 409));
      return id;
    }));
    for (const id of simultaneas) {
      assert.equal(await conContexto(contextos[0], () => FacturaVenta.countDocuments({ "origen.presupuestos": id })), 1);
    }

    const idAlbaran = await crearPresupuesto();
    const conversionesAlbaran = await Promise.all(Array.from({ length: 8 }, () => fetch(`${base}/${idAlbaran}/albaran`, { method: "POST", headers: { "X-Test-Tenant": "a" } })));
    assert.equal(conversionesAlbaran.filter((respuesta) => respuesta.status === 201).length, 1);
    const albaran = await (conversionesAlbaran.find((respuesta) => respuesta.status === 201)).json();
    const facturasDesdeAlbaran = await Promise.all(Array.from({ length: 8 }, () => fetch(`http://127.0.0.1:${servidor.address().port}/api/albaranes-venta/facturar`, { method: "POST", headers: { "Content-Type": "application/json", "X-Test-Tenant": "a" }, body: JSON.stringify({ ids: [albaran._id] }) })));
    assert.equal(facturasDesdeAlbaran.filter((respuesta) => respuesta.status === 201).length, 1);
    assert.ok(facturasDesdeAlbaran.filter((respuesta) => respuesta.status !== 201).every((respuesta) => respuesta.status === 409));
    assert.equal(await conContexto(contextos[0], () => FacturaVenta.countDocuments({ "origen.albaranes": albaran._id })), 1);

    const idMixto = await crearPresupuesto();
    const mixtas = await Promise.all([
      convertir(idMixto, "a"),
      fetch(`${base}/${idMixto}/albaran`, { method: "POST", headers: { "X-Test-Tenant": "a" } }),
    ]);
    assert.equal(mixtas.filter((respuesta) => respuesta.status === 201).length, 1);
    assert.equal(mixtas.filter((respuesta) => respuesta.status === 409).length, 1);
    assert.equal(await conContexto(contextos[0], async () => {
      const [facturas, albaranes] = await Promise.all([FacturaVenta.countDocuments({ "origen.presupuestos": idMixto }), AlbaranVenta.countDocuments({ "origen.presupuestos": idMixto })]);
      return facturas + albaranes;
    }), 1);

    const presupuestoInterrumpido = await crearPresupuesto();
    const ModeloPresupuesto = contextos[0].conn.model("Presupuesto");
    const guardarPresupuesto = ModeloPresupuesto.prototype.save;
    ModeloPresupuesto.prototype.save = async function (...argumentos) {
      if (String(this._id) === presupuestoInterrumpido && this.facturaVenta) throw new Error("Fallo simulado al enlazar la factura");
      return guardarPresupuesto.apply(this, argumentos);
    };
    try {
      const respuesta = await convertir(presupuestoInterrumpido, "a");
      assert.equal(respuesta.status, 500);
      assert.match((await respuesta.json()).error, /Antes de reintentar/);
    } finally {
      ModeloPresupuesto.prototype.save = guardarPresupuesto;
    }
    assert.equal(await conContexto(contextos[0], () => FacturaVenta.countDocuments({ "origen.presupuestos": presupuestoInterrumpido })), 1);
    const editarInterrumpido = await fetch(`${base}/${presupuestoInterrumpido}`, { method: "PUT", headers: { "Content-Type": "application/json", "X-Test-Tenant": "a" }, body: JSON.stringify({ cliente: clientes[0], lineas: [{ descripcion: "Cambio después del fallo", cantidad: 1, precioUnitario: 1, iva: 21 }] }) });
    assert.equal(editarInterrumpido.status, 409);
    assert.equal((await fetch(`${base}/${presupuestoInterrumpido}`, { method: "DELETE", headers: { "X-Test-Tenant": "a" } })).status, 409);
    assert.equal((await fetch(`${base}/${presupuestoInterrumpido}/estado`, { method: "POST", headers: { "Content-Type": "application/json", "X-Test-Tenant": "a" }, body: JSON.stringify({ estado: "aceptado" }) })).status, 409);
    await contextos[0].conn.collection("presupuestos").updateOne({ _id: new mongoose.Types.ObjectId(presupuestoInterrumpido) }, { $set: { "conversion.fecha": new Date(0) } });
    assert.equal((await convertir(presupuestoInterrumpido, "a")).status, 409);
    assert.equal(await conContexto(contextos[0], () => FacturaVenta.countDocuments({ "origen.presupuestos": presupuestoInterrumpido })), 1);

    const articulo = await contextos[0].conn.collection("articulos").insertOne({ descripcion: "Tablero ficticio", tipo: "articulo", stock: 10 });
    const presupuestoStock = await fetch(base, { method: "POST", headers: { "Content-Type": "application/json", "X-Test-Tenant": "a" }, body: JSON.stringify({ cliente: clientes[0], lineas: [{ articulo: articulo.insertedId, descripcion: "Tablero ficticio", cantidad: 1, precioUnitario: 20, iva: 21 }] }) });
    assert.equal(presupuestoStock.status, 201);
    const idPresupuestoStock = (await presupuestoStock.json())._id;
    const ModeloArticulo = contextos[0].conn.model("Articulo");
    const actualizarArticulo = ModeloArticulo.findByIdAndUpdate;
    ModeloArticulo.findByIdAndUpdate = async function () { throw new Error("Fallo simulado al actualizar stock"); };
    try {
      const respuesta = await fetch(`${base}/${idPresupuestoStock}/albaran`, { method: "POST", headers: { "X-Test-Tenant": "a" } });
      assert.equal(respuesta.status, 500);
      assert.match((await respuesta.json()).error, /stock/);
    } finally {
      ModeloArticulo.findByIdAndUpdate = actualizarArticulo;
    }
    assert.equal(await conContexto(contextos[0], () => AlbaranVenta.countDocuments({ "origen.presupuestos": idPresupuestoStock })), 1);
    const albaranStock = await conContexto(contextos[0], () => AlbaranVenta.findOne({ "origen.presupuestos": idPresupuestoStock }).lean());
    assert.ok(albaranStock.conversion?.fecha);
    assert.equal((await fetch(`http://127.0.0.1:${servidor.address().port}/api/albaranes-venta/facturar`, { method: "POST", headers: { "Content-Type": "application/json", "X-Test-Tenant": "a" }, body: JSON.stringify({ ids: [albaranStock._id] }) })).status, 409);
    assert.equal((await contextos[0].conn.collection("articulos").findOne({ _id: articulo.insertedId })).stock, 10);
    assert.equal((await fetch(`${base}/${idPresupuestoStock}/albaran`, { method: "POST", headers: { "X-Test-Tenant": "a" } })).status, 409);
    const urlAlbaranes = `http://127.0.0.1:${servidor.address().port}/api/albaranes-venta`;
    const cabecerasAlbaran = { "Content-Type": "application/json", "X-Test-Tenant": "a" };
    const cuerpoAlbaran = (cantidad) => JSON.stringify({ cliente: clientes[0], lineas: [{ articulo: articulo.insertedId, descripcion: "Tablero ficticio", cantidad, precioUnitario: 20, iva: 21 }] });
    const albaranNuevo = await fetch(urlAlbaranes, { method: "POST", headers: cabecerasAlbaran, body: cuerpoAlbaran(2) });
    assert.equal(albaranNuevo.status, 201);
    const idAlbaranNuevo = (await albaranNuevo.json())._id;
    assert.equal((await contextos[0].conn.collection("articulos").findOne({ _id: articulo.insertedId })).stock, 8);
    assert.equal((await fetch(`${urlAlbaranes}/${idAlbaranNuevo}`, { method: "PUT", headers: cabecerasAlbaran, body: cuerpoAlbaran(3) })).status, 200);
    assert.equal((await contextos[0].conn.collection("articulos").findOne({ _id: articulo.insertedId })).stock, 7);
    assert.equal((await fetch(`${urlAlbaranes}/${idAlbaranNuevo}`, { method: "DELETE", headers: cabecerasAlbaran })).status, 200);
    assert.equal((await contextos[0].conn.collection("articulos").findOne({ _id: articulo.insertedId })).stock, 10);
    const albaranParaFallo = await fetch(urlAlbaranes, { method: "POST", headers: cabecerasAlbaran, body: cuerpoAlbaran(2) });
    assert.equal(albaranParaFallo.status, 201);
    const idAlbaranParaFallo = (await albaranParaFallo.json())._id;
    ModeloArticulo.findByIdAndUpdate = async function () { throw new Error("Fallo simulado durante edición"); };
    try {
      const respuesta = await fetch(`${urlAlbaranes}/${idAlbaranParaFallo}`, { method: "PUT", headers: cabecerasAlbaran, body: cuerpoAlbaran(3) });
      assert.equal(respuesta.status, 500);
      assert.match((await respuesta.json()).error, /stock/);
    } finally {
      ModeloArticulo.findByIdAndUpdate = actualizarArticulo;
    }
    assert.equal((await fetch(`${urlAlbaranes}/${idAlbaranParaFallo}`, { method: "PUT", headers: cabecerasAlbaran, body: cuerpoAlbaran(3) })).status, 409);
    assert.equal((await fetch(`${urlAlbaranes}/${idAlbaranParaFallo}`, { method: "DELETE", headers: cabecerasAlbaran })).status, 409);
    assert.equal((await fetch(`${urlAlbaranes}/facturar`, { method: "POST", headers: cabecerasAlbaran, body: JSON.stringify({ ids: [idAlbaranParaFallo] }) })).status, 409);
    assert.equal((await contextos[0].conn.collection("articulos").findOne({ _id: articulo.insertedId })).stock, 8);

    const presupuestoAlbaranInterrumpido = await crearPresupuesto();
    const respuestaAlbaran = await fetch(`${base}/${presupuestoAlbaranInterrumpido}/albaran`, { method: "POST", headers: { "X-Test-Tenant": "a" } });
    assert.equal(respuestaAlbaran.status, 201);
    const albaranInterrumpido = await respuestaAlbaran.json();
    const ModeloAlbaran = contextos[0].conn.model("AlbaranVenta");
    const actualizarAlbaranes = ModeloAlbaran.updateMany;
    ModeloAlbaran.updateMany = async function (...argumentos) {
      if (argumentos[1]?.facturaVenta) throw new Error("Fallo simulado al enlazar el albarán");
      return actualizarAlbaranes.apply(this, argumentos);
    };
    const urlFacturarAlbaranes = `http://127.0.0.1:${servidor.address().port}/api/albaranes-venta/facturar`;
    const facturarInterrumpido = () => fetch(urlFacturarAlbaranes, { method: "POST", headers: { "Content-Type": "application/json", "X-Test-Tenant": "a" }, body: JSON.stringify({ ids: [albaranInterrumpido._id] }) });
    try {
      const respuesta = await facturarInterrumpido();
      assert.equal(respuesta.status, 500);
      assert.match((await respuesta.json()).error, /Antes de reintentar/);
    } finally {
      ModeloAlbaran.updateMany = actualizarAlbaranes;
    }
    assert.equal(await conContexto(contextos[0], () => FacturaVenta.countDocuments({ "origen.albaranes": albaranInterrumpido._id })), 1);
    await contextos[0].conn.collection("albaranventas").updateOne({ _id: new mongoose.Types.ObjectId(albaranInterrumpido._id) }, { $set: { "conversion.fecha": new Date(0) } });
    assert.equal((await facturarInterrumpido()).status, 409);
    assert.equal(await conContexto(contextos[0], () => FacturaVenta.countDocuments({ "origen.albaranes": albaranInterrumpido._id })), 1);
  } finally {
    if (servidor) await new Promise((resolver, rechazar) => servidor.close((error) => error ? rechazar(error) : resolver()));
    for (const nombre of nombres) {
      if (basesPropias && nombre.startsWith("filanex_test_presupuestos_") && nombre.endsWith(sufijo) && mongoose.connection.readyState === 1) await mongoose.connection.useDb(nombre).dropDatabase();
    }
    await mongoose.disconnect();
  }
});
