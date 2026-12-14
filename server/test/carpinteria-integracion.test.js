import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import express from "express";
import { conexionTenant, conContexto } from "../src/models/tenant.js";
import "../src/models/Empresa.js";
import carpinteria from "../src/routes/carpinteria.js";
import { requiereModulo } from "../src/config/modulos.js";
import presupuestos from "../src/routes/presupuestos.js";
import albaranesVenta from "../src/routes/albaranes-venta.js";
import facturasVenta from "../src/routes/facturas-venta.js";
import facturasCompra from "../src/routes/facturas-compra.js";
import FacturaVenta from "../src/models/FacturaVenta.js";
import FacturaCompra from "../src/models/FacturaCompra.js";

const uri = process.env.TEST_MONGODB_URI;

test("trabajos, archivos, guardados simultáneos y separación de empresas", { skip: !uri }, async () => {
  const url = new URL(uri);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.port, "27019");
  assert.equal(url.username, "");
  assert.equal(url.password, "");
  assert.ok(!["R2_ENDPOINT", "R2_ACCESS_KEY", "R2_SECRET_KEY", "R2_BUCKET", "S3_ENDPOINT", "S3_ACCESS_KEY", "S3_SECRET_KEY", "S3_BUCKET"].some((clave) => process.env[clave]), "La prueba no debe usar almacenamiento remoto");
  const sufijo = randomUUID().replaceAll("-", "");
  const nombres = [`filanex_test_carpinteria_a_${sufijo}`, `filanex_test_carpinteria_b_${sufijo}`];
  const anterior = process.cwd();
  const temporal = await fs.mkdtemp(path.join(os.tmpdir(), "filanex-carpinteria-"));
  let servidor;
  let basesPropias = false;
  try {
    process.chdir(temporal);
    await mongoose.connect("mongodb://127.0.0.1:27019/filanex_test_carpinteria_plataforma", { serverSelectionTimeoutMS: 3000 });
    const existentes = await mongoose.connection.db.admin().listDatabases({ nameOnly: true });
    assert.ok(nombres.every((nombre) => !existentes.databases.some((base) => base.name === nombre)));
    basesPropias = true;
    const contextos = nombres.map((nombre, indice) => ({ conn: conexionTenant(nombre), slug: `prueba-carpinteria-${indice}-${sufijo}`, dbName: nombre }));
    const clientes = [];
    for (const contexto of contextos) {
      await contexto.conn.collection("empresas").insertOne({ nombre: "Empresa de prueba", nif: "B12345678", modulos: ["carpinteria"] });
      const cliente = await contexto.conn.collection("clientes").insertOne({ nombre: "Cliente de prueba", nif: "12345678Z" });
      clientes.push(String(cliente.insertedId));
    }
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      const contexto = contextos[req.get("X-Test-Tenant") === "b" ? 1 : 0];
      req.contextoEmpresa = contexto;
      conContexto(contexto, next);
    });
    app.use("/api/carpinteria", requiereModulo("carpinteria"), carpinteria);
    app.use("/api/presupuestos", presupuestos);
    app.use("/api/albaranes-venta", albaranesVenta);
    app.use("/api/facturas-venta", facturasVenta);
    app.use("/api/facturas-compra", facturasCompra);
    app.use((error, req, res, next) => res.status(error.status || 500).json({ error: error.message }));
    servidor = await new Promise((resolver) => { const instancia = app.listen(0, "127.0.0.1", () => resolver(instancia)); });
    const base = `http://127.0.0.1:${servidor.address().port}/api/carpinteria`;
    const llamar = (ruta, opciones = {}) => fetch(base + ruta, opciones);
    const json = (objeto, metodo = "POST", tenant = "a") => ({ method: metodo, headers: { "Content-Type": "application/json", "X-Test-Tenant": tenant }, body: JSON.stringify(objeto) });
    await contextos[1].conn.collection("empresas").updateOne({}, { $set: { modulos: [] } });
    assert.equal((await llamar("/trabajos", { headers: { "X-Test-Tenant": "b" } })).status, 403);
    await contextos[1].conn.collection("empresas").updateOne({}, { $set: { modulos: ["carpinteria"] } });
    const creadoRespuesta = await llamar("/trabajos", json({ cliente: clientes[0], titulo: "Armario de prueba", medidas: [{ nombre: "Puerta", ancho: 500, unidad: "mm" }] }));
    assert.equal(creadoRespuesta.status, 201);
    const creado = await creadoRespuesta.json();
    const ajeno = await llamar(`/trabajos/${creado._id}`, { headers: { "X-Test-Tenant": "b" } });
    assert.equal(ajeno.status, 404);
    const clienteAjeno = await llamar("/trabajos", json({ cliente: clientes[0], titulo: "No debe guardarse" }, "POST", "b"));
    assert.equal(clienteAjeno.status, 400);
    const cambio = { cliente: clientes[0], titulo: "Armario modificado", version: creado.__v, medidas: [] };
    const respuestas = await Promise.all([llamar(`/trabajos/${creado._id}`, json(cambio, "PUT")), llamar(`/trabajos/${creado._id}`, json(cambio, "PUT"))]);
    assert.deepEqual(respuestas.map((respuesta) => respuesta.status).sort(), [200, 409]);
    const guardado = await (await llamar(`/trabajos/${creado._id}`)).json();
    assert.equal(guardado.titulo, "Armario modificado");
    assert.equal(guardado.medidas.length, 0);
    const formulario = new FormData();
    formulario.append("archivo", new Blob(["documento de prueba"], { type: "application/pdf" }), "ejemplo.pdf");
    const subida = await llamar(`/trabajos/${creado._id}/documentos`, { method: "POST", body: formulario });
    assert.equal(subida.status, 201);
    const conArchivo = await subida.json();
    const documento = conArchivo.documentos[0];
    const descarga = await llamar(`/trabajos/${creado._id}/documentos/${documento._id}`);
    assert.equal(await descarga.text(), "documento de prueba");
    const descargaAjena = await llamar(`/trabajos/${creado._id}/documentos/${documento._id}`, { headers: { "X-Test-Tenant": "b" } });
    assert.equal(descargaAjena.status, 404);

    const otroTrabajoRespuesta = await llamar("/trabajos", json({ cliente: clientes[0], titulo: "Cocina completa de prueba", direccionMontaje: "Calle Ficticia 1" }));
    const otroTrabajo = await otroTrabajoRespuesta.json();
    const aceptado = await llamar(`/trabajos/${otroTrabajo._id}/aceptar`, { method: "POST" });
    assert.equal(aceptado.status, 200);
    assert.ok((await aceptado.json()).aceptadoEn);
    const presupuestoRespuesta = await llamar(`/trabajos/${otroTrabajo._id}/presupuesto`, json({ lineas: [{ descripcion: "Cocina a medida", cantidad: 1, precioUnitario: 100, iva: 21 }] }));
    assert.equal(presupuestoRespuesta.status, 201, await presupuestoRespuesta.clone().text());
    const conPresupuesto = await presupuestoRespuesta.json();
    const presupuestoId = conPresupuesto.presupuesto._id;
    assert.equal((await llamar(`/trabajos/${otroTrabajo._id}/presupuesto`, json({ lineas: [{ descripcion: "Duplicado", cantidad: 1, precioUnitario: 1, iva: 21 }] }))).status, 409);
    const api = base.slice(0, -"/carpinteria".length);
    const borradoPresupuesto = await fetch(`${api}/presupuestos/${presupuestoId}`, { method: "DELETE" });
    assert.equal(borradoPresupuesto.status, 409);
    const albaranRespuesta = await fetch(`${api}/presupuestos/${presupuestoId}/albaran`, { method: "POST" });
    assert.equal(albaranRespuesta.status, 201, await albaranRespuesta.clone().text());
    const albaran = await albaranRespuesta.json();
    const facturarAlbaran = () => fetch(`${api}/albaranes-venta/facturar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [albaran._id] }) });
    const facturaRespuesta = await facturarAlbaran();
    assert.equal(facturaRespuesta.status, 201, await facturaRespuesta.clone().text());
    const factura = await facturaRespuesta.json();
    assert.equal(factura.vencimiento, factura.fechaExpedicion);
    let detalleVenta = await (await llamar(`/trabajos/${otroTrabajo._id}`)).json();
    assert.equal(detalleVenta.albaranes.length, 1);
    assert.equal(detalleVenta.facturas.length, 1);
    assert.equal(detalleVenta.facturas[0].pendienteCobro, null);
    assert.equal((await fetch(`${api}/facturas-venta/${factura._id}`, { method: "DELETE" })).status, 200);
    detalleVenta = await (await llamar(`/trabajos/${otroTrabajo._id}`)).json();
    assert.equal(detalleVenta.facturas.length, 0);
    assert.equal(detalleVenta.albaranes[0].estado, "pendiente");
    assert.equal(detalleVenta.presupuesto.facturaVenta ?? null, null);
    const segundaFacturaRespuesta = await facturarAlbaran();
    assert.equal(segundaFacturaRespuesta.status, 201);
    const segundaFactura = await segundaFacturaRespuesta.json();
    await conContexto(contextos[0], () => FacturaVenta.updateOne({ _id: segundaFactura._id }, { $set: { estado: "emitida" }, $push: { cobros: { fecha: new Date(), importe: 21, metodo: "efectivo" } } }));
    detalleVenta = await (await llamar(`/trabajos/${otroTrabajo._id}`)).json();
    assert.equal(detalleVenta.facturas[0].cobrado, 21);
    assert.equal(detalleVenta.facturas[0].pendienteCobro, 100);

    const proveedor = await contextos[0].conn.collection("proveedores").insertOne({ nombre: "Proveedor ficticio", nif: "B00000000" });
    const compra = await conContexto(contextos[0], () => FacturaCompra.create({ proveedor: proveedor.insertedId, numeroFacturaProveedor: "FC-PRUEBA", fechaFactura: new Date(), lineas: [{ descripcion: "Tablero", cantidad: 1, precioUnitario: 50, iva: 21 }], baseImponible: 50, cuotaIva: 10.5, total: 60.5, estado: "validada" }));
    const vincularCompra = await llamar(`/trabajos/${otroTrabajo._id}/compras`, json({ tipo: "factura", compraId: compra._id, vincular: true, contabilizar: true }, "PUT"));
    assert.equal(vincularCompra.status, 200, await vincularCompra.clone().text());
    const conCompra = await vincularCompra.json();
    assert.equal(conCompra.compras.length, 1);
    assert.equal(conCompra.resumenCostes.real.comprasVinculadas, 50);
    assert.equal(conCompra.resumenCostes.real.totalConocido, 50);
    assert.equal((await fetch(`${api}/facturas-compra/${compra._id}`, { method: "DELETE" })).status, 409);
    const compraAjena = await llamar(`/trabajos/${otroTrabajo._id}/compras`, json({ tipo: "factura", compraId: compra._id, vincular: true }, "PUT", "b"));
    assert.equal(compraAjena.status, 404);
    const ModeloTrabajo = contextos[0].conn.model("TrabajoCarpinteria");
    const guardarTrabajo = ModeloTrabajo.prototype.save;
    ModeloTrabajo.prototype.save = async function (...argumentos) {
      if (String(this._id) === otroTrabajo._id) throw new Error("Fallo simulado al guardar el trabajo");
      return guardarTrabajo.apply(this, argumentos);
    };
    try {
      const interrupcion = await llamar(`/trabajos/${otroTrabajo._id}/compras`, json({ tipo: "factura", compraId: compra._id, vincular: true, contabilizar: false }, "PUT"));
      assert.equal(interrupcion.status, 500);
      assert.match((await interrupcion.json()).error, /Antes de reintentar/);
    } finally {
      ModeloTrabajo.prototype.save = guardarTrabajo;
    }
    const detalleTrasFallo = await (await llamar(`/trabajos/${otroTrabajo._id}`)).json();
    assert.equal(detalleTrasFallo.compras.length, 1);
    assert.equal(detalleTrasFallo.compras[0].contabilizado, true);
    assert.equal((await llamar(`/trabajos/${creado._id}/compras`, json({ tipo: "factura", compraId: compra._id, vincular: true }, "PUT"))).status, 409);
    ModeloTrabajo.prototype.save = async function (...argumentos) {
      if (String(this._id) === otroTrabajo._id) throw new Error("Fallo simulado al desvincular");
      return guardarTrabajo.apply(this, argumentos);
    };
    try {
      assert.equal((await llamar(`/trabajos/${otroTrabajo._id}/compras`, json({ tipo: "factura", compraId: compra._id, vincular: false }, "PUT"))).status, 500);
    } finally {
      ModeloTrabajo.prototype.save = guardarTrabajo;
    }
    const detalleIncompleto = await (await llamar(`/trabajos/${otroTrabajo._id}`)).json();
    assert.equal(detalleIncompleto.resumenCostes.real.vinculacionesIncompletas, true);
    assert.equal(detalleIncompleto.resumenCostes.resultadoSinIva, null);
    assert.equal((await llamar(`/trabajos/${otroTrabajo._id}/compras`, json({ tipo: "factura", compraId: compra._id, vincular: true, contabilizar: true }, "PUT"))).status, 200);
    const desvincular = await llamar(`/trabajos/${otroTrabajo._id}/compras`, json({ tipo: "factura", compraId: compra._id, vincular: false }, "PUT"));
    assert.equal(desvincular.status, 200);
    assert.equal((await desvincular.json()).resumenCostes.real.totalConocido, 0);

    const archivo = await llamar(`/trabajos/${creado._id}/archivar`, json({ version: conArchivo.__v }));
    assert.equal(archivo.status, 200);
    const lista = await (await llamar("/trabajos")).json();
    assert.equal(lista.length, 1);
    const listadoConArchivados = await (await llamar("/trabajos?archivados=1")).json();
    assert.equal(listadoConArchivados.length, 2);

    const trabajoConcurrente = await (await llamar("/trabajos", json({ cliente: clientes[0], titulo: "Presupuesto simultáneo" }))).json();
    const crearPresupuesto = (id) => llamar(`/trabajos/${id}/presupuesto`, json({ lineas: [{ descripcion: "Trabajo de prueba", cantidad: 1, precioUnitario: 100, iva: 21 }] }));
    const simultaneos = await Promise.all(Array.from({ length: 8 }, () => crearPresupuesto(trabajoConcurrente._id)));
    assert.equal(simultaneos.filter((respuesta) => respuesta.status === 201).length, 1);
    assert.equal(simultaneos.filter((respuesta) => respuesta.status === 409).length, 7);
    assert.equal(await contextos[0].conn.collection("presupuestos").countDocuments({ trabajoCarpinteria: new mongoose.Types.ObjectId(trabajoConcurrente._id) }), 1);

    const trabajoInterrumpido = await (await llamar("/trabajos", json({ cliente: clientes[0], titulo: "Presupuesto interrumpido" }))).json();
    const actualizarTrabajo = ModeloTrabajo.findOneAndUpdate;
    ModeloTrabajo.findOneAndUpdate = function (...argumentos) {
      if (String(argumentos[0]?._id) === trabajoInterrumpido._id && argumentos[1]?.$set?.presupuesto) throw new Error("Fallo simulado al enlazar presupuesto");
      return actualizarTrabajo.apply(this, argumentos);
    };
    try {
      const respuesta = await crearPresupuesto(trabajoInterrumpido._id);
      assert.equal(respuesta.status, 500);
      assert.match((await respuesta.json()).error, /Antes de reintentar/);
    } finally {
      ModeloTrabajo.findOneAndUpdate = actualizarTrabajo;
    }
    const pendiente = await contextos[0].conn.collection("trabajocarpinterias").findOne({ _id: new mongoose.Types.ObjectId(trabajoInterrumpido._id) });
    assert.ok(pendiente.reservaPresupuesto?.id);
    assert.equal(await contextos[0].conn.collection("presupuestos").countDocuments({ _id: pendiente.reservaPresupuesto.id, trabajoCarpinteria: pendiente._id }), 1);
    assert.equal((await crearPresupuesto(trabajoInterrumpido._id)).status, 409);
    assert.equal((await llamar(`/trabajos/${trabajoInterrumpido._id}`, json({ version: pendiente.__v, titulo: "No modificar" }, "PUT"))).status, 409);
  } finally {
    if (servidor) await new Promise((resolver, rechazar) => servidor.close((error) => error ? rechazar(error) : resolver()));
    for (const nombre of nombres) {
      if (basesPropias && nombre.startsWith("filanex_test_carpinteria_") && nombre.endsWith(sufijo) && mongoose.connection.readyState === 1) await mongoose.connection.useDb(nombre).dropDatabase();
    }
    await mongoose.disconnect();
    process.chdir(anterior);
    await fs.rm(temporal, { recursive: true, force: true });
  }
});
