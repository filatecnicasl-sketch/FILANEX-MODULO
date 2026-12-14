import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import mongoose from "mongoose";
import Estudio from "../src/models/EstudioEnergia.js";
import router from "../src/routes/energia-estudios.js";
import { compararFacturaLuz } from "../src/services/comparar-factura-luz.js";

const periodos = ["P1", "P2", "P3", "P4", "P5", "P6"];
const factura = {
  periodoDesde: "2026-10-01", periodoHasta: "2026-11-01", diasPeriodo: 31, consumoPeriodo: 6321,
  importeTerminoPotencia: 92.36, importeTerminoEnergia: 861.04, importeRed: 187.94,
  importeReactiva: 27.96, importeExcesos: 3.78, importeAlquiler: 11.01,
  baseImpuestoElectricidad: 1173.08, porcentajeImpuestoElectricidad: 5.11269632, importeImpuestoElectricidad: 59.98,
  baseImponible: 1244.07, importeIva: 261.25, importeTotal: 1505.32,
  potencia: [38.62, 21.39, 10.56, 9.51, 7.09, 5.19].map((importe, indice) => ({ tramo: periodos[indice], kw: 20.784, dias: 31, importe })),
  energia: [[1590, 216.59], [1556, 211.96], [3175, 432.49]].map(([kwh, importe], indice) => ({ tramo: periodos[indice + 3], kwh, importe })),
};
const oferta = {
  potencia: Object.fromEntries(periodos.map((periodo) => [periodo, 0.03])),
  energia: { P4: 0.12, P5: 0.12, P6: 0.12 },
  redModo: "separada", red: 187.94, reactiva: 27.96, excesos: 3.78, alquiler: 11.01,
  otros: 0, impuesto: 5.11269632, iva: 21,
};

test("calcula el mismo periodo con cada unidad y compara ambos totales", () => {
  const datos = compararFacturaLuz(factura, oferta);
  assert.deepEqual(datos.faltan, []);
  assert.equal(datos.resultado.potencia, 115.98);
  assert.equal(datos.resultado.energia, 758.52);
  assert.equal(datos.resultado.baseImpuesto, 1094.18);
  assert.equal(datos.resultado.impuesto, 55.94);
  assert.equal(datos.resultado.iva, 243.84);
  assert.equal(datos.resultado.total, 1404.97);
  assert.equal(datos.resultado.diferencia, 100.35);
  assert.deepEqual(datos.resultado.lineas.energia.map(({ periodo }) => periodo), ["P4", "P5", "P6"]);
});

test("no duplica la red incluida, detecta sobrecoste y no estima oferta incompleta", () => {
  assert.equal(compararFacturaLuz(factura, { ...oferta, redModo: "incluida" }).resultado.red, 0);
  assert.ok(compararFacturaLuz(factura, { ...oferta, energia: { P4: 0.5, P5: 0.5, P6: 0.5 } }).resultado.diferencia < 0);
  const incompleta = compararFacturaLuz(factura, { ...oferta, energia: { P4: 0, P6: 0.12 }, red: undefined });
  assert.equal(incompleta.resultado, undefined);
  assert.match(incompleta.faltan.join(" "), /energ[ií]a P5/);
  assert.doesNotMatch(incompleta.faltan.join(" "), /energ[ií]a P[1-4]/);
  assert.match(incompleta.faltan.join(" "), /red/);
  assert.equal(compararFacturaLuz({ ...factura, diasPeriodo: 32 }, oferta).resultado, undefined);
  assert.equal(compararFacturaLuz(factura).resultado, undefined);
});

test("API: borrador sin falso ahorro, bloqueo de envío y guardado del cálculo en el estudio", async (t) => {
  void Estudio.schema;
  const modelo = mongoose.connection.model("EstudioEnergia");
  let guardado;
  t.mock.method(modelo, "create", async (datos) => (guardado = new Estudio(datos)));
  t.mock.method(modelo, "findById", async () => guardado);
  t.mock.method(modelo.prototype, "save", async function () { guardado = this; return this; });
  const app = express();
  app.use(express.json(), router);
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(() => server.close());
  const enviar = (ruta, datos, method = "POST") => fetch(`http://127.0.0.1:${server.address().port}${ruta}`, {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(datos),
  });
  const inicial = await enviar("/", { tipo: "luz", tarifaActual: "3.0TD", costeAnualActual: 17723.93, comparativaPeriodo: { factura } });
  assert.equal(inicial.status, 201);
  const borrador = await inicial.json();
  assert.equal(borrador.ahorroAnual, null);
  assert.equal(borrador.comparativaPeriodo.resultado, undefined);
  assert.equal((await enviar(`/${borrador._id}/estado`, { estado: "enviado" })).status, 400);
  assert.equal((await enviar("/comparar", { tipo: "luz", tarifaActual: "3.0TD" })).status, 400);
  const actualizado = await enviar(`/${borrador._id}`, { comparativaPeriodo: { factura, oferta } }, "PUT");
  assert.equal(actualizado.status, 200);
  const estudio = await actualizado.json();
  assert.equal(estudio.comparativaPeriodo.resultado.total, 1404.97);
  assert.equal(guardado.comparativaPeriodo.factura.importeTotal, 1505.32);
  assert.equal(estudio.costeAnualActual, null);
});
