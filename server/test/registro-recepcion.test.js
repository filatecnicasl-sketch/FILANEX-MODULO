import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import express from "express";
import mongoose from "mongoose";
import taller from "../src/routes/taller.js";
import { conexionTenant, conContexto } from "../src/models/tenant.js";
import Valoracion from "../src/models/Valoracion.js";
import { datosParaPdf } from "../src/services/documentoPdfData.js";

const habilitada = process.env.TEST_RECEPCION === "1";
test("recepción privada: permisos, historial, concurrencia y órdenes por siniestro", { skip: !habilitada }, async () => {
  await mongoose.connect("mongodb://127.0.0.1:27019", { serverSelectionTimeoutMS: 5000 });
  const sufijo = randomUUID().replaceAll("-", "");
  const contextos = ["taller", "ajeno"].map((slug) => {
    const dbName = `filanex_test_recepcion_${slug}_${sufijo}`;
    return { slug, dbName, conn: conexionTenant(dbName) };
  });
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.usuario = { rol: req.get("x-rol") || "admin", nombre: "Administración prueba", sub: "cuenta-prueba" };
    conContexto(contextos[req.get("x-ajeno") ? 1 : 0], next);
  });
  app.use("/taller", taller);
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    res.status(error.status || 500).json({ error: error.message });
  });
  const servidor = app.listen(0, "127.0.0.1");
  await once(servidor, "listening");
  async function pedir(ruta, metodo = "GET", cuerpo, estado = 200, cabeceras = {}) {
    const respuesta = await fetch(`http://127.0.0.1:${servidor.address().port}/taller${ruta}`, {
      method: metodo, headers: { "Content-Type": "application/json", ...cabeceras },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    const texto = await respuesta.text();
    if (estado !== null) assert.equal(respuesta.status, estado, `${metodo} ${ruta}: ${texto}`);
    return { estado: respuesta.status, datos: texto.startsWith("{") || texto.startsWith("[") ? JSON.parse(texto) : null, cache: respuesta.headers.get("cache-control") };
  }
  try {
    await Promise.all(contextos.map(({ conn }) => conn.collection("empresas").insertOne({ nombre: "Taller sintético", modulos: ["taller"] })));
    const matricula = "1234ZZZ";
    const valoraciones = await conContexto(contextos[0], () => Valoracion.create(["A", "B"].map((letra) => ({
      numero: `PER-${letra}`, matricula, numeroSiniestro: `SIN-${letra}`, lineas: [{ descripcion: `TRABAJO ${letra}` }],
    }))));
    const { datos: vehiculo } = await pedir("/vehiculos", "POST", { matricula, clienteNombre: "Titular de prueba" }, 201);
    const { datos: cita } = await pedir("/citas", "POST", { matricula, fecha: "2026-12-14", hora: "09:00", clienteNombre: "Titular de prueba", numeroSiniestro: "SIN-A" }, 201);
    const { datos: recepcion } = await pedir("/recepcion", "POST", { matricula, citaId: cita._id, nombreCliente: "Titular de prueba", personaRecepcion: "Contacto recepción" }, 201);
    const orden = recepcion.orden;
    const { datos: segunda } = await pedir("/ordenes", "POST", { matricula, vehiculo: vehiculo._id, numeroSiniestro: "SIN-B" }, 201);
    assert.deepEqual(orden.lineas.map(({ descripcion }) => descripcion), ["TRABAJO A"]);
    assert.deepEqual(segunda.lineas.map(({ descripcion }) => descripcion), ["TRABAJO B"]);
    const enlazadas = await conContexto(contextos[0], () => Valoracion.find({ _id: { $in: valoraciones.map(({ _id }) => _id) } }).sort({ numero: 1 }).lean());
    assert.deepEqual(enlazadas.map(({ orden: id }) => String(id)), [orden._id, segunda._id]);

    const ruta = `/ordenes/${orden._id}/registro-recepcion`;
    const nuevo = { nombre: "CONTACTO-PRIVADO", documento: "IDENTIFICADOR-PRUEBA", domicilio: "DOMICILIO-PRUEBA", telefono: "111000222", revision: null };
    await pedir(ruta, "GET", undefined, 403, { "x-rol": "usuario" });
    await pedir(ruta, "PUT", nuevo, 403, { "x-rol": "usuario" });
    await pedir(ruta, "GET", undefined, 404, { "x-ajeno": "1" });
    const vacio = await pedir(ruta);
    assert.equal(vacio.datos.registro, null);
    assert.equal(vacio.cache, "private, no-store");
    const { datos: guardado } = await pedir(ruta, "PUT", nuevo);
    assert.equal(guardado.registro.documento, nuevo.documento);
    assert.equal(guardado.registro.cambios[0].cuenta, "cuenta-prueba");
    assert.equal((await pedir(ruta)).datos.registro.domicilio, nuevo.domicilio);
    const edicion = { ...nuevo, revision: guardado.registro.revision, telefono: "" };
    const ediciones = await Promise.all([pedir(ruta, "PUT", edicion, null), pedir(ruta, "PUT", { ...edicion, domicilio: "Cambio simultáneo" }, null)]);
    assert.deepEqual(ediciones.map(({ estado }) => estado).sort(), [200, 409]);
    const reabierto = (await pedir(ruta)).datos.registro;
    assert.equal(reabierto.telefono, "");
    assert.equal(reabierto.cambios.length, 2);
    assert.equal((await pedir(`/ordenes/${segunda._id}/registro-recepcion`)).datos.registro, null);

    await pedir(`/ordenes/${orden._id}`, "PUT", { estado: "entregado", personaRecogida: "Contacto recogida" });
    const historial = (await pedir(`/vehiculos/${vehiculo._id}/documentos`)).datos.ordenes.find((item) => item._id === orden._id);
    assert.equal(historial.clienteNombre, "Titular de prueba");
    assert.equal(historial.personaRecepcion, "Contacto recepción");
    assert.equal(historial.personaRecogida, "Contacto recogida");
    assert.equal(historial.registroRecepcion, undefined);
    const { formData } = await conContexto(contextos[0], () => datosParaPdf("parte-taller", orden._id));
    assert.match(JSON.stringify(formData), /TRABAJO A/);
    assert.doesNotMatch(JSON.stringify(formData), /TRABAJO B|CONTACTO-PRIVADO|IDENTIFICADOR-PRUEBA|DOMICILIO-PRUEBA|Contacto recepción|Contacto recogida/);
  } finally {
    servidor.close();
    await Promise.all(contextos.map(({ conn }) => conn.dropDatabase()));
    await mongoose.disconnect();
  }
});
