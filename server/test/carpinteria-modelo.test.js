import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import TrabajoCarpinteria from "../src/models/TrabajoCarpinteria.js";

const cliente = new mongoose.Types.ObjectId();

test("una ficha admite medidas y distingue costes sin registrar", async () => {
  const trabajo = new TrabajoCarpinteria({ cliente, titulo: "Armario", medidas: [{ nombre: "Hueco", ancho: 2000, unidad: "mm" }], materiales: [{ descripcion: "Tablero" }] });
  await trabajo.validate();
  assert.equal(trabajo.materiales[0].costeUnitarioReal, null);
  assert.equal(trabajo.medidas[0].unidad, "mm");
  assert.equal(trabajo.costesRealesCompletos, false);
});

test("rechaza medidas negativas y estados desconocidos", async () => {
  const trabajo = new TrabajoCarpinteria({ cliente, titulo: "Armario", estado: "desconocido", medidas: [{ nombre: "Pieza", ancho: -1 }] });
  await assert.rejects(trabajo.validate(), (error) => Boolean(error.errors.estado && error.errors["medidas.0.ancho"]));
});

test("protege el borrado físico del histórico", async () => {
  const trabajo = new TrabajoCarpinteria({ cliente, titulo: "Armario" });
  await assert.rejects(trabajo.deleteOne(), /eliminación física está protegida/);
});
