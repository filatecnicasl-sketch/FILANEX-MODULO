import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import mongoose from "mongoose";
import Suministro from "../src/models/Suministro.js";
import router from "../src/routes/energia-suministros.js";
import { avisosDetalleFactura, normalizarDetalleFactura } from "../src/services/factura-luz-detalle.js";
import { prepararDetalleFactura } from "../../client/src/pages/energia/detalleFacturaLuzDatos.js";

const factura = {
  periodoDesde: "2026-10-01", periodoHasta: "2026-11-01", diasPeriodo: 31, consumoPeriodo: 6321,
  importeTerminoPotencia: 92.36, importeTerminoEnergia: 861.04, importeRed: 187.94,
  importeReactiva: 27.96, importeExcesos: 3.78, importeAlquiler: 11.01,
  baseImpuestoElectricidad: 1173.08, porcentajeImpuestoElectricidad: 5.11269632, importeImpuestoElectricidad: 59.98,
  baseImponible: 1244.07, importeIva: 261.25, importeTotal: 1505.32,
  potencia: [[0.0599372, 38.62], [0.03319937, 21.39], [0.01638817, 10.56], [0.01475749, 9.51], [0.01099726, 7.09], [0.00806147, 5.19]]
    .map(([precio, importe], indice) => ({ tramo: `P${indice + 1}`, kw: 20.784, dias: 31, precio, importe })),
  energia: [[1590, 216.59], [1556, 211.96], [3175, 432.49]].map(([kwh, importe], indice) => ({ tramo: `P${indice + 4}`, kwh, precio: 0.136218, importe })),
  red: [[1590, 0.031295, 49.76], [1556, 0.032006, 49.80], [3175, 0.027835, 88.38]].map(([kwh, precio, importe], indice) => ({ tramo: `P${indice + 4}`, kwh, precio, importe })),
};

test("conserva P1–P6 de potencia y P4–P6 de consumo y red sin mezclar unidades ni redondear precios", () => {
  const detalle = normalizarDetalleFactura(prepararDetalleFactura(factura));
  assert.deepEqual(detalle, factura);
  assert.deepEqual(avisosDetalleFactura(detalle), []);
  const documento = new Suministro({ cups: "ES00000000000000000001", tipo: "luz", facturaDetalle: detalle });
  assert.equal(documento.validateSync(), undefined);
  assert.deepEqual(documento.toObject().facturaDetalle, factura);
  assert.equal(new Suministro({ tipo: "gas" }).toObject().facturaDetalle, undefined);
});

test("preserva el cero explícito y cargos negativos; los datos ausentes nunca se convierten en cero", () => {
  const detalle = prepararDetalleFactura({ importeRed: "", importeReactiva: "0", otros: [{ tramo: "Descuento", importe: "-1,25" }],
    energia: [{ tramo: "P4", precio: "0,136218", importe: "" }, { tramo: "P4 (subperiodo)", precio: "0,12" }] });
  const guardado = normalizarDetalleFactura({ ...detalle, diasPeriodo: "30", periodoHasta: "2026-02-30", inesperado: "ignorar" });
  assert.deepEqual(guardado, detalle);
  assert.equal(guardado.importeReactiva, 0);
  assert.equal(guardado.importeRed, undefined);
  assert.equal(guardado.energia[0].importe, undefined);
  assert.equal(guardado.energia.length, 2);
  assert.equal(normalizarDetalleFactura({ periodoHasta: "2026-11-01" }), undefined);
  assert.throws(() => prepararDetalleFactura({ consumoPeriodo: "1.000,50" }));
  assert.throws(() => prepararDetalleFactura({ diasPeriodo: "2,5" }));
});

test("detecta importes que no concilian sin modificar lo que figura en la factura", () => {
  const detalle = structuredClone(factura);
  detalle.potencia[0].precio = 1;
  detalle.baseImponible = 1100;
  detalle.importeImpuestoElectricidad = 11;
  const anterior = structuredClone(detalle);
  const avisos = avisosDetalleFactura(detalle).join(" ");
  assert.match(avisos, /precios e importes de potencia/);
  assert.match(avisos, /no suman la base imponible/);
  assert.match(avisos, /IVA no coincide/);
  assert.match(avisos, /importe del impuesto eléctrico/);
  assert.deepEqual(detalle, anterior);
});

test("API aislada: alta, edición sin desglose y bloqueo de facturas anteriores", async (t) => {
  const cups = "ES00000000000000000001";
  let registro;
  const modelo = mongoose.connection.model("Suministro");
  t.mock.method(modelo, "findOne", async () => null);
  t.mock.method(modelo, "create", async (datos) => {
    registro = new Suministro(datos).toObject();
    return registro;
  });
  t.mock.method(modelo, "findById", async () => registro);
  t.mock.method(modelo, "findOneAndUpdate", async (filtro, cambio) => {
    assert.deepEqual(filtro._id, registro._id);
    registro = new Suministro({ ...registro, ...cambio.$set }).toObject();
    return registro;
  });
  const app = express();
  app.use(express.json(), router);
  const server = await new Promise((resolve) => {
    const instancia = app.listen(0, "127.0.0.1", () => resolve(instancia));
  });
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  const enviar = (method, path, body) => fetch(url + path, {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const alta = await enviar("POST", "/", { cups, tipo: "luz", facturaDetalle: factura });
  assert.equal(alta.status, 201);
  const documento = await alta.json();
  assert.deepEqual(documento.facturaDetalle, factura);
  const ficha = `/${documento._id}`;
  const editar = await enviar("PUT", ficha, { notas: "Cambio independiente" });
  assert.equal(editar.status, 200);
  assert.deepEqual((await editar.json()).facturaDetalle, factura);
  const atrasada = await enviar("PUT", ficha, { facturaDetalle: { ...factura, periodoHasta: "2026-10-31" } });
  assert.equal(atrasada.status, 409);
  const sinFecha = await enviar("PUT", ficha, { facturaDetalle: { importeTotal: 3 } });
  assert.equal(sinFecha.status, 409);
  const sustituir = await enviar("PUT", ficha, { facturaDetalle: { ...factura, periodoHasta: "2026-11-02", importeTotal: 1500 } });
  assert.equal(sustituir.status, 200);
  assert.equal((await sustituir.json()).facturaDetalle.importeTotal, 1500);
});
