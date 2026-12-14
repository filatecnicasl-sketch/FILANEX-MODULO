import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import mongoose from "mongoose";
import Cliente from "../src/models/Cliente.js";
import Contador from "../src/models/Contador.js";
import Suministro from "../src/models/Suministro.js";
import router from "../src/routes/energia-suministros.js";

test("el alta por factura reutiliza el NIF, conserva la dirección fiscal y no cambia un titular existente", async (t) => {
  const fichas = [];
  const cliente = mongoose.connection.model(Cliente.modelName);
  const contador = mongoose.connection.model(Contador.modelName);
  const suministro = mongoose.connection.model(Suministro.modelName);
  let cuenta = 0;
  let vinculado;
  t.mock.method(cliente, "find", (filtro) => ({ select() { return this; }, limit() { return this; },
    lean: async () => fichas.filter((ficha) => filtro.$or[1].nif.test(ficha.nif)).slice(0, 2) }));
  t.mock.method(cliente, "findById", (id) => ({ lean: async () => fichas.find((ficha) => ficha._id.equals(id)) }));
  t.mock.method(cliente, "distinct", async () => []);
  t.mock.method(contador, "init", async () => contador);
  t.mock.method(contador, "findOneAndUpdate", async () => ({ valor: ++cuenta }));
  t.mock.method(cliente, "create", async (datos) => {
    const ficha = { _id: new mongoose.Types.ObjectId(), ...datos };
    fichas.push(ficha);
    return ficha;
  });
  t.mock.method(suministro, "findOne", async () => null);
  t.mock.method(suministro, "create", async (datos) => (vinculado = new Suministro(datos)));
  t.mock.method(suministro, "findById", async () => vinculado);
  const app = express();
  app.use(express.json(), router);
  app.use((error, req, res, next) => res.status(error.status ?? 500).json({ error: error.message }));
  const server = await new Promise((resolve) => {
    const instancia = app.listen(0, "127.0.0.1", () => resolve(instancia));
  });
  t.after(() => server.close());
  const enviar = (body, method = "POST", ruta = "/") => fetch(`http://127.0.0.1:${server.address().port}${ruta}`, {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const altaTitular = { nombre: "Titular de prueba", nif: "12.345.678-z", calle: "Calle Fiscal 3", cp: "01001", ciudad: "Vitoria", provincia: "Álava" };
  const datos = { cups: "ES00000000000000000001", tipo: "luz", direccion: { calle: "Calle Contador 7" }, altaTitular };
  assert.equal((await enviar({ ...datos, altaTitular: { ...altaTitular, nif: "12345678A" } })).status, 400);
  assert.equal(fichas.length, 0);
  const primera = await enviar(datos);
  assert.equal(primera.status, 201, await primera.clone().text());
  const alta = await primera.json();
  assert.equal(alta.cliente, String(fichas[0]._id));
  assert.equal(alta.direccion.calle, "Calle Contador 7");
  assert.equal(fichas[0].direccion.calle, "Calle Fiscal 3");
  assert.equal(fichas[0].direccion.cp, "01001");
  assert.equal(fichas[0].direccion.provincia, "Álava");
  const repetida = await enviar({ ...datos, cups: "ES00000000000000000002", altaTitular: { ...altaTitular, nombre: "OCR diferente", calle: "Otra calle" } });
  assert.equal(repetida.status, 201);
  assert.equal((await repetida.json()).cliente, alta.cliente);
  assert.equal(fichas.length, 1);
  assert.equal(fichas[0].nombre, "Titular de prueba");
  assert.equal(fichas[0].direccion.calle, "Calle Fiscal 3");
  const cambio = await enviar(datos, "PUT", `/${vinculado._id}`);
  assert.equal(cambio.status, 409);
  fichas[0].archivado = true;
  assert.equal((await enviar(datos)).status, 409);
  fichas[0].archivado = false;
  fichas.push({ ...fichas[0], _id: new mongoose.Types.ObjectId(), nif: "12.345.678-Z" });
  assert.equal((await enviar(datos)).status, 409);
});
