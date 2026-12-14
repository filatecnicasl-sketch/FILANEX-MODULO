import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import express from "express";
import { conexionTenant, conContexto } from "../src/models/tenant.js";
import "../src/models/Cliente.js";
import facturas from "../src/routes/facturas-venta.js";
import { idempotencia } from "../src/middleware/idempotencia.js";
import { datosParaPdf } from "../src/services/documentoPdfData.js";

const uri = process.env.TEST_MONGODB_URI;

test("emisión, interrupciones, stock y datos de empresa permanecen aislados", { skip: !uri }, async () => {
  const url = new URL(uri);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.port, "27019");
  assert.equal(url.username, "");
  assert.equal(url.password, "");
  const sufijo = randomUUID().replaceAll("-", "").slice(0, 20);
  const nombres = [`filanex_test_emision_a_${sufijo}`, `filanex_test_emision_b_${sufijo}`];
  let servidor;
  let basesPropias = false;
  try {
    await mongoose.connect("mongodb://127.0.0.1:27019/filanex_test_emision_plataforma", { serverSelectionTimeoutMS: 3000 });
    const existentes = await mongoose.connection.db.admin().listDatabases({ nameOnly: true });
    assert.ok(nombres.every((nombre) => !existentes.databases.some((base) => base.name === nombre)));
    basesPropias = true;
    const contextos = nombres.map((nombre) => ({ conn: conexionTenant(nombre), slug: "demototal", dbName: nombre }));
    const clientes = [];
    const articulos = [];
    for (const [indice, contexto] of contextos.entries()) {
      await contexto.conn.collection("empresas").insertOne({ nombre: `Empresa ficticia ${indice}`, nif: "B12345674", sepa: { iban: indice === 0 ? "ES1111111111111111111111" : "ES2222222222222222222222" }, verifactu: { envioActivo: false } });
      clientes.push((await contexto.conn.collection("clientes").insertOne({ nombre: "Cliente ficticio", nif: "12345678Z" })).insertedId);
      articulos.push((await contexto.conn.collection("articulos").insertOne({ descripcion: "Tablero ficticio", tipo: "articulo", stock: 10 })).insertedId);
    }
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { const contexto = contextos[req.get("X-Test-Tenant") === "b" ? 1 : 0]; req.contextoEmpresa = contexto; conContexto(contexto, next); });
    app.use("/api", idempotencia);
    app.use("/api/facturas-venta", facturas);
    app.use((error, req, res, next) => res.status(error.status || 500).json({ error: error.message }));
    servidor = await new Promise((resolver) => { const instancia = app.listen(0, "127.0.0.1", () => resolver(instancia)); });
    const base = `http://127.0.0.1:${servidor.address().port}/api/facturas-venta`;
    const crear = async (indice = 0) => {
      const respuesta = await fetch(base, { method: "POST", headers: { "Content-Type": "application/json", "X-Test-Tenant": indice === 0 ? "a" : "b" }, body: JSON.stringify({ cliente: clientes[indice], lineas: [{ articulo: articulos[indice], descripcion: "Tablero ficticio", cantidad: 2, precioUnitario: 10, iva: 21 }] }) });
      assert.equal(respuesta.status, 201);
      return (await respuesta.json())._id;
    };
    const operar = (id, accion, metodo = "POST") => fetch(`${base}/${id}${accion}`, { method: metodo, headers: { "Content-Type": "application/json" }, body: metodo === "DELETE" ? undefined : "{}" });
    const factura = await crear();
    const simultaneas = await Promise.all(Array.from({ length: 6 }, () => operar(factura, "/emitir")));
    assert.equal(simultaneas.filter((respuesta) => respuesta.status === 200).length, 1);
    assert.equal(simultaneas.filter((respuesta) => respuesta.status === 409).length, 5);
    assert.equal(await contextos[0].conn.collection("registrofacturacions").countDocuments({ facturaVenta: new mongoose.Types.ObjectId(factura) }), 1);
    assert.equal((await contextos[0].conn.collection("articulos").findOne({ _id: articulos[0] })).stock, 8);
    const cobrar = (importe) => fetch(`${base}/${factura}/cobros`, { method: "POST", headers: { "Content-Type": "application/json", "X-Idem-Key": "cobro-prueba" }, body: JSON.stringify({ importe, metodo: "efectivo" }) });
    const cobrosRepetidos = await Promise.all(Array.from({ length: 6 }, () => cobrar(5)));
    assert.ok(cobrosRepetidos.every((respuesta) => respuesta.status === 200));
    assert.equal((await cobrar(6)).status, 409);
    const facturaCobrada = await contextos[0].conn.collection("facturaventas").findOne({ _id: new mongoose.Types.ObjectId(factura) });
    assert.equal(facturaCobrada.cobros.length, 1);
    assert.equal(facturaCobrada.cobros[0].importe, 5);
    assert.ok(facturaCobrada.cobros[0]._id);
    assert.equal((await fetch(`${base}/${factura}/cobros/${facturaCobrada.cobros[0]._id}`, { method: "DELETE" })).status, 200);
    assert.equal((await cobrar(5)).status, 200);
    assert.equal((await contextos[0].conn.collection("facturaventas").findOne({ _id: new mongoose.Types.ObjectId(factura) })).cobros.length, 0);
    const documentoA = await conContexto(contextos[0], () => datosParaPdf("factura-venta", factura));
    const facturaB = await crear(1);
    const documentoB = await conContexto(contextos[1], () => datosParaPdf("factura-venta", facturaB));
    assert.equal(documentoA.formData["pago.cuenta"], "C/C ES11 1111 1111 1111 1111 1111");
    assert.equal(documentoB.formData["pago.cuenta"], "C/C ES22 2222 2222 2222 2222 2222");
    await assert.rejects(conContexto(contextos[1], () => datosParaPdf("factura-venta", factura)), /Factura no encontrada/);

    const interrumpida = await crear();
    const ModeloFactura = contextos[0].conn.model("FacturaVenta");
    const guardar = ModeloFactura.prototype.save;
    ModeloFactura.prototype.save = async function (...argumentos) {
      if (String(this._id) === interrumpida && this.estado === "emitida") throw new Error("Fallo simulado después del registro fiscal");
      return guardar.apply(this, argumentos);
    };
    try {
      const respuesta = await operar(interrumpida, "/emitir");
      assert.equal(respuesta.status, 500);
      assert.match((await respuesta.json()).error, /Antes de reintentar/);
    } finally {
      ModeloFactura.prototype.save = guardar;
    }
    const pendiente = await contextos[0].conn.collection("facturaventas").findOne({ _id: new mongoose.Types.ObjectId(interrumpida) });
    assert.equal(pendiente.estado, "borrador");
    assert.ok(pendiente.emisionEnCurso);
    assert.equal(await contextos[0].conn.collection("registrofacturacions").countDocuments({ facturaVenta: pendiente._id }), 1);
    assert.equal((await operar(interrumpida, "/emitir")).status, 409);
    assert.equal((await operar(interrumpida, "", "PUT")).status, 409);
    assert.equal((await operar(interrumpida, "", "DELETE")).status, 409);
    assert.equal((await contextos[0].conn.collection("articulos").findOne({ _id: articulos[0] })).stock, 8);

    const rectificaciones = await Promise.all(Array.from({ length: 4 }, () => operar(factura, "/rectificativa")));
    assert.equal(rectificaciones.filter((respuesta) => respuesta.status === 201).length, 1);
    assert.equal(rectificaciones.filter((respuesta) => respuesta.status === 409).length, 3);
    assert.equal(await contextos[0].conn.collection("facturaventas").countDocuments({ rectifica: new mongoose.Types.ObjectId(factura) }), 1);
    assert.equal((await contextos[0].conn.collection("articulos").findOne({ _id: articulos[0] })).stock, 10);

    const falloStock = await crear();
    const ModeloArticulo = contextos[0].conn.model("Articulo");
    const actualizarArticulo = ModeloArticulo.findByIdAndUpdate;
    ModeloArticulo.findByIdAndUpdate = async () => { throw new Error("Fallo simulado al mover stock"); };
    try {
      const respuesta = await operar(falloStock, "/emitir");
      assert.equal(respuesta.status, 500);
      assert.match((await respuesta.json()).error, /Antes de reintentar/);
    } finally {
      ModeloArticulo.findByIdAndUpdate = actualizarArticulo;
    }
    const emisionPendiente = await contextos[0].conn.collection("facturaventas").findOne({ _id: new mongoose.Types.ObjectId(falloStock) });
    assert.equal(emisionPendiente.estado, "emitida");
    assert.ok(emisionPendiente.emisionEnCurso);
    assert.equal((await operar(falloStock, "/rectificativa")).status, 409);
    assert.equal((await contextos[0].conn.collection("articulos").findOne({ _id: articulos[0] })).stock, 10);

    const paraRectificar = await crear();
    assert.equal((await operar(paraRectificar, "/emitir")).status, 200);
    ModeloFactura.prototype.save = async function (...argumentos) {
      if (String(this._id) === paraRectificar && this.estado === "rectificada") throw new Error("Fallo simulado al enlazar la rectificativa");
      return guardar.apply(this, argumentos);
    };
    try {
      const respuesta = await operar(paraRectificar, "/rectificativa");
      assert.equal(respuesta.status, 500);
      assert.match((await respuesta.json()).error, /Antes de reintentar/);
    } finally {
      ModeloFactura.prototype.save = guardar;
    }
    const rectificacionPendiente = await contextos[0].conn.collection("facturaventas").findOne({ _id: new mongoose.Types.ObjectId(paraRectificar) });
    assert.ok(rectificacionPendiente.rectificacionEnCurso);
    assert.equal(await contextos[0].conn.collection("facturaventas").countDocuments({ rectifica: rectificacionPendiente._id }), 1);
    assert.equal((await operar(paraRectificar, "/rectificativa")).status, 409);
    assert.equal((await contextos[0].conn.collection("articulos").findOne({ _id: articulos[0] })).stock, 8);
  } finally {
    if (servidor) await new Promise((resolver) => servidor.close(resolver));
    if (basesPropias) for (const nombre of nombres) await mongoose.connection.useDb(nombre).dropDatabase();
    await mongoose.disconnect();
  }
});
