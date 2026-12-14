import assert from "node:assert/strict";
import { puedeUsarRuta, tieneRestricciones, empresaParaRestringido, permisosValidos, puedeLeerAdjunto } from "../src/config/permisos.js";

const admin = { rol: "admin", permisos: undefined };
const superadmin = { rol: "usuario", superadmin: true, permisos: [] };
const legado = { rol: "usuario" }; // sin lista: conserva todo
const mecanico = { rol: "usuario", permisos: ["taller"] };
const nada = { rol: "usuario", permisos: [] };

const caso = (u, m, r) => puedeUsarRuta(u, m, r);

// Sin restricciones
assert.equal(tieneRestricciones(admin), false);
assert.equal(tieneRestricciones(superadmin), false);
assert.equal(tieneRestricciones(legado), false);
assert.equal(tieneRestricciones(mecanico), true);
for (const r of ["/facturas-venta", "/usuarios", "/backups", "/empresa/series"]) {
  assert.equal(caso(admin, "GET", r), true);
  assert.equal(caso(legado, "GET", r), true);
  assert.equal(caso(superadmin, "GET", r), true);
}

// Mecánico (solo Taller)
for (const r of ["/taller/ordenes", "/taller/citas?x=1", "/taller"]) {
  assert.equal(caso(mecanico, "GET", r), true, r);
  assert.equal(caso(mecanico, "POST", r), true, r);
}
assert.equal(caso(mecanico, "DELETE", "/taller/ordenes/1"), true); // lo decide la propia ruta de taller
for (const r of [
  "/facturas-venta", "/facturas-compra", "/tesoreria/cobros", "/tesoreria", "/resumen", "/remesas",
  "/informes/ventas", "/proveedores", "/gastos", "/verifactu", "/usuarios", "/backups", "/auditoria/resumen",
  "/certificado", "/correo/config", "/whatsapp/config", "/energia/suministros", "/asesoria", "/mi-asesoria",
  "/notificaciones", "/tpv", "/carpinteria", "/servicio/ordenes", "/telefonia/llamadas", "/empresa/series",
  "/empresa/cierres", "/empresa/logo", "/recurrencias", "/asistente", "/presupuestos-compra",
]) {
  assert.equal(caso(mecanico, "GET", r), false, `debería bloquear GET ${r}`);
}
// Apoyo de Taller: alta rápida y selector de clientes, artículos en lectura e impresión del parte.
assert.equal(caso(mecanico, "GET", "/clientes"), true);
assert.equal(caso(mecanico, "POST", "/clientes/rapido"), true);
assert.equal(caso(mecanico, "PUT", "/clientes/1"), false);
assert.equal(caso(mecanico, "DELETE", "/clientes/1"), false);
assert.equal(caso(mecanico, "GET", "/articulos"), true);
assert.equal(caso(mecanico, "POST", "/articulos"), false);
assert.equal(caso(mecanico, "GET", "/presupuestos"), false);
assert.equal(caso(mecanico, "POST", "/presupuestos"), false);
assert.equal(caso(mecanico, "GET", "/documentos/factura-venta/1/pdf"), false);
// Empresa: solo la ficha básica en lectura
assert.equal(caso(mecanico, "GET", "/empresa"), true);
assert.equal(caso(mecanico, "PUT", "/empresa"), false);
assert.equal(caso(mecanico, "POST", "/empresa/logo"), false);
// Libres
assert.equal(caso(mecanico, "POST", "/propuestas"), true);

// Sin ninguna casilla: nada de áreas ni apoyo
assert.equal(caso(nada, "GET", "/taller/ordenes"), false);
assert.equal(caso(nada, "GET", "/clientes"), false);
assert.equal(caso(nada, "GET", "/facturas-venta"), false);
assert.equal(caso(nada, "GET", "/empresa"), true);
assert.equal(caso(nada, "GET", "/propuestas"), true);

// Dar solo Ventas no abre Taller ni Tesorería
const ventas = { rol: "usuario", permisos: ["ventas"] };
assert.equal(caso(ventas, "GET", "/facturas-venta"), true);
assert.equal(caso(ventas, "GET", "/taller/ordenes"), false);
assert.equal(caso(ventas, "GET", "/tesoreria"), false);

// Datos de empresa reducidos: sin IBAN, correo ni claves
const reducida = empresaParaRestringido({
  _id: 1, nombre: "X", nif: "B1", sepa: { iban: "ES00" }, correo: { passwordCifrada: "s" },
  certificado: {}, verifactu: {}, contadores: {}, modulos: ["taller"], taller: { a: 1 },
});
assert.deepEqual(Object.keys(reducida).sort(), ["_id", "modulos", "nif", "nombre", "taller"]);

// Claves inválidas descartadas
assert.deepEqual(permisosValidos(["taller", "taller", "hack", 3]), ["taller"]);
assert.deepEqual(permisosValidos("taller"), []);


assert.equal(caso(mecanico, "GET", "/documentos/parte-taller/1/pdf"), true);
assert.equal(caso(mecanico, "GET", "/formatos/default/factura-venta"), false);
assert.equal(caso(mecanico, "GET", "/formatos/default/entrada-taller"), true);
assert.equal(caso(mecanico, "POST", "/clientes/importar-excel"), false);
assert.equal(caso(mecanico, "POST", "/taller/ordenes/1/FACTURAR"), false);
assert.equal(caso(mecanico, "GET", "/taller/operarios/informe"), false);
assert.equal(caso(ventas, "GET", "/documentos/factura-venta/1/pdf"), true);
assert.equal(puedeLeerAdjunto(mecanico, "taller"), true);
assert.equal(puedeLeerAdjunto(mecanico, "extractos"), false);

console.log("permisos: todas las comprobaciones OK");
