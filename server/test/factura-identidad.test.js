import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import express from "express";
import mongoose from "mongoose";
import clientes from "../src/routes/clientes.js";
import facturas from "../src/routes/facturas-venta.js";
import Cliente from "../src/models/Cliente.js";
import FacturaVenta from "../src/models/FacturaVenta.js";
import { conContexto } from "../src/models/tenant.js";

const clienteId = new mongoose.Types.ObjectId();
const facturaId = new mongoose.Types.ObjectId();
const ClienteModelo = mongoose.connection.model(Cliente.modelName);
const FacturaModelo = mongoose.connection.model(FacturaVenta.modelName);

async function servidorPrueba(accion) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => conContexto({ conn: mongoose.connection, slug: "demototal", dbName: "simulacion" }, next));
  app.use("/clientes", clientes);
  app.use("/facturas", facturas);
  app.use((error, req, res, next) => res.status(error.status || 500).json({ error: error.message }));
  const servidor = app.listen(0, "127.0.0.1");
  await once(servidor, "listening");
  try {
    await accion(`http://127.0.0.1:${servidor.address().port}`);
  } finally {
    await new Promise(resolve => servidor.close(resolve));
  }
}

test("cliente con factura no se borra ni se archiva", async context => {
  context.mock.method(ClienteModelo, "findById", async () => ({ _id: clienteId, nombre: "Cliente de prueba" }));
  context.mock.method(mongoose.Model, "countDocuments", async function () { return this.modelName === "FacturaVenta" ? 1 : 0; });
  let archivo = false;
  context.mock.method(ClienteModelo, "findOneAndUpdate", async () => { archivo = true; });
  await servidorPrueba(async base => {
    const respuesta = await fetch(`${base}/clientes/${clienteId}`, { method: "DELETE" });
    const cuerpo = await respuesta.json();
    assert.equal(respuesta.status, 409);
    assert.ok(cuerpo.referencias.some(referencia => referencia.entidad === "FacturaVenta"));
    assert.equal(archivo, false);
  });
});

test("emisión de factura completa exige cliente y NIF válido antes de numerar", async context => {
  let cliente;
  let liberaciones = 0;
  context.mock.method(FacturaModelo, "findOneAndUpdate", async () => ({ _id: facturaId }));
  context.mock.method(FacturaModelo, "findById", () => ({ populate: async () => ({ cliente }) }));
  context.mock.method(FacturaModelo, "updateOne", async () => { liberaciones++; });
  await servidorPrueba(async base => {
    for (const valor of [null, { nombre: "Prueba", nif: "SIN NIF 1" }, { nombre: "Prueba", nif: "12345678A" }, { nombre: "Prueba", nif: "12345678Z", archivado: true }]) {
      cliente = valor;
      const respuesta = await fetch(`${base}/facturas/${facturaId}/emitir`, { method: "POST" });
      assert.equal(respuesta.status, 409, JSON.stringify(valor));
    }
    assert.equal(liberaciones, 4);
  });
});
