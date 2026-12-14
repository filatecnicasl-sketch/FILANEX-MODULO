import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { serializarRegistro } from "../src/services/registro-cola.js";
import { formatearIban, prepararCuentaFactura } from "../src/services/cuentaFactura.js";
import { conContexto } from "../src/models/tenant.js";
import { proteccionFacturacionActiva } from "../src/services/referenciasEntidad.js";

const siguienteTurno = () => new Promise((resolver) => setImmediate(resolver));

test("la cola mantiene el orden aunque el cliente se desconecte", async () => {
  const eventos = [];
  let terminarPrimero;
  let terminarSegundo;
  const esperaPrimero = new Promise((resolver) => { terminarPrimero = resolver; });
  const esperaSegundo = new Promise((resolver) => { terminarSegundo = resolver; });
  const primero = serializarRegistro(async () => {
    eventos.push("primero-inicio");
    await esperaPrimero;
    eventos.push("primero-fin");
  });
  const segundo = serializarRegistro(async () => {
    eventos.push("segundo");
    terminarSegundo();
  });
  const respuesta = new EventEmitter();
  primero({}, respuesta, assert.fail);
  await siguienteTurno();
  respuesta.emit("close");
  segundo({}, {}, assert.fail);
  await siguienteTurno();
  assert.deepEqual(eventos, ["primero-inicio"]);
  terminarPrimero();
  await esperaSegundo;
  assert.deepEqual(eventos, ["primero-inicio", "primero-fin", "segundo"]);
});

test("la protección publicada conserva el alcance por empresa", () => {
  assert.equal(conContexto({ slug: "local" }, () => proteccionFacturacionActiva()), true);
  assert.equal(conContexto({ slug: "demototal" }, () => proteccionFacturacionActiva()), true);
  assert.equal(conContexto({ slug: "otro-tenant" }, () => proteccionFacturacionActiva()), false);
});

test("la cuenta de la factura procede de sus datos y no altera la plantilla guardada", () => {
  const plantilla = { elements: [{ id: "pago", type: "text", text: "{{pago.metodo}}", x: 10, y: 20, w: 60, h: 5 }, { id: "inferior", type: "text", text: "Condiciones", x: 10, y: 29, w: 60, h: 5 }] };
  const primera = prepararCuentaFactura(plantilla, { "pago.cuenta": "C/C ES12 3456" });
  const segunda = prepararCuentaFactura(plantilla, { "pago.cuenta": "C/C ES98 7654" });
  assert.equal(formatearIban("es12 3456"), "ES12 3456");
  assert.equal(primera.elements.find((elemento) => elemento.id === "cuenta-cobro-empresa").text, "{{pago.cuenta}}");
  assert.equal(segunda.elements.find((elemento) => elemento.id === "cuenta-cobro-empresa").text, "{{pago.cuenta}}");
  assert.equal(plantilla.elements.length, 2);
  assert.equal(plantilla.elements[1].y, 29);
  assert.ok(primera.elements[1].y > 29);
  assert.equal(prepararCuentaFactura(plantilla, { "pago.cuenta": "" }), plantilla);
});
