import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
import express from "express";
import { chromium } from "playwright";
import { conexionTenant, conContexto } from "../src/models/tenant.js";
import "../src/models/Empresa.js";
import "../src/models/Proveedor.js";
import carpinteria from "../src/routes/carpinteria.js";
import { requiereModulo } from "../src/config/modulos.js";
import presupuestos from "../src/routes/presupuestos.js";
import albaranes from "../src/routes/albaranes-venta.js";
import facturas from "../src/routes/facturas-venta.js";
import { idempotencia } from "../src/middleware/idempotencia.js";
import FacturaCompra from "../src/models/FacturaCompra.js";

const uri = process.env.TEST_MONGODB_URI;
const dist = fileURLToPath(new URL("../../client/dist/", import.meta.url));

test("pantalla de carpintería con API y base temporales", { skip: !uri }, async () => {
  const url = new URL(uri);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.port, "27019");
  assert.equal(url.username, "");
  assert.equal(url.password, "");
  assert.ok(!["R2_ENDPOINT", "R2_ACCESS_KEY", "R2_SECRET_KEY", "R2_BUCKET", "S3_ENDPOINT", "S3_ACCESS_KEY", "S3_SECRET_KEY", "S3_BUCKET"].some((clave) => process.env[clave]));
  const sufijo = randomUUID().replaceAll("-", "");
  const nombre = `filanex_test_carp_ui_${sufijo}`;
  const anterior = process.cwd();
  const temporal = await fs.mkdtemp(path.join(os.tmpdir(), "filanex-carpinteria-ui-"));
  let servidor;
  let navegador;
  let basePropia = false;
  try {
    process.chdir(temporal);
    await mongoose.connect("mongodb://127.0.0.1:27019/filanex_test_carpinteria_plataforma", { serverSelectionTimeoutMS: 3000 });
    const existentes = await mongoose.connection.db.admin().listDatabases({ nameOnly: true });
    assert.ok(!existentes.databases.some((base) => base.name === nombre));
    basePropia = true;
    const conn = conexionTenant(nombre);
    const contexto = { conn, slug: `carpinteria-ui-${sufijo}`, dbName: nombre };
    await conn.collection("empresas").insertOne({ nombre: "Empresa ficticia", nif: "B12345674", modulos: ["carpinteria"], verifactu: { envioActivo: false } });
    const cliente = await conn.collection("clientes").insertOne({ nombre: "Cliente ficticio", nif: "12345678Z", codigo: 1 });
    const proveedor = await conn.collection("proveedores").insertOne({ nombre: "Proveedor ficticio" });
    const compra = await conContexto(contexto, () => FacturaCompra.create({ proveedor: proveedor.insertedId, numeroFacturaProveedor: "PRUEBA-50", estado: "validada", baseImponible: 50, total: 60.5 }));
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.contextoEmpresa = contexto; conContexto(contexto, next); });
    app.get("/api/empresa", (req, res) => res.json({ nombre: "Empresa ficticia", modulos: ["carpinteria"] }));
    app.get("/api/auth/me", (req, res) => res.json({ nombre: "Prueba", rol: "admin", permisos: null }));
    app.get("/api/clientes", async (req, res) => res.json(await conn.collection("clientes").find({}).toArray()));
    app.use("/api", idempotencia);
    app.use("/api/carpinteria", requiereModulo("carpinteria"), carpinteria);
    app.use("/api/presupuestos", presupuestos);
    app.use("/api/albaranes-venta", albaranes);
    app.use("/api/facturas-venta", facturas);
    app.use("/api", (req, res) => res.json([]));
    app.use(express.static(dist));
    app.get("*", (req, res) => res.sendFile(path.join(dist, "index.html")));
    app.use((error, req, res, next) => res.status(error.status || 500).json({ error: error.message }));
    servidor = await new Promise((resolver) => { const instancia = app.listen(0, "127.0.0.1", () => resolver(instancia)); });
    const origen = `http://127.0.0.1:${servidor.address().port}`;
    navegador = await chromium.launch({ headless: true });
    const pagina = await navegador.newPage();
    pagina.setDefaultTimeout(10000);
    const errores = [];
    pagina.on("pageerror", (error) => errores.push(error.message));
    await pagina.route("**/*", (ruta) => new URL(ruta.request().url()).origin === origen ? ruta.continue() : ruta.abort());
    await pagina.addInitScript(() => {
      if (!sessionStorage.getItem("filanex-token")) sessionStorage.setItem("filanex-token", `x.${btoa(JSON.stringify({ rol: "admin", sub: "usuario-prueba", db: "filanex_test_empresa_a", t: "prueba-a" }))}.x`);
    });
    await pagina.goto(`${origen}/carpinteria`);
    await pagina.getByRole("button", { name: "Nuevo trabajo" }).click();
    await pagina.getByPlaceholder("Busca por nombre, NIF o número de cliente").fill("Cliente ficticio");
    await pagina.getByRole("button", { name: /Cliente ficticio/ }).click();
    await pagina.getByLabel("Trabajo", { exact: true }).fill("Armario demostración");
    await pagina.getByRole("button", { name: "Añadir pieza" }).click();
    await pagina.getByLabel("Pieza o zona").fill("Puerta izquierda");
    await pagina.getByRole("button", { name: "Guardar trabajo" }).click();
    await pagina.getByText("Costes previstos conocidos:").waitFor();
    const trabajo = await conn.collection("trabajocarpinterias").findOne({ titulo: "Armario demostración" });
    assert.ok(trabajo);
    assert.equal(String(trabajo.cliente), String(cliente.insertedId));
    await pagina.getByLabel("Descripción", { exact: true }).last().fill("Fabricación de armario");
    await pagina.getByLabel("Importe sin IVA").fill("100");
    await pagina.getByRole("button", { name: "Crear presupuesto" }).click();
    await pagina.getByRole("link", { name: "Ver presupuesto", exact: true }).waitFor();
    await pagina.getByRole("button", { name: "Marcar presupuesto como aceptado" }).click();
    await pagina.getByText(/aceptado.*121,00/).waitFor();
    await pagina.getByLabel("Facturas de compra").selectOption(String(compra._id));
    await pagina.getByLabel("Facturas de compra").locator("../..").getByRole("button", { name: "Vincular" }).click();
    await pagina.getByText("PRUEBA-50", { exact: true }).waitFor();
    assert.equal(await pagina.getByRole("link", { name: "Ver listado de facturas de compra" }).getAttribute("href"), "/compras/facturas");
    await pagina.getByLabel("Incluir base sin IVA en coste real").click();
    await pagina.getByText(/Costes reales conocidos: 50,00/).waitFor();
    const materiales = pagina.locator("section").filter({ has: pagina.getByRole("heading", { name: "Materiales y herrajes" }) });
    await materiales.getByRole("button", { name: "Añadir línea" }).click();
    await materiales.getByLabel("Descripción").fill("Tablero");
    await pagina.getByLabel("Cantidad real").fill("1");
    await pagina.getByLabel("Coste unitario real").fill("50");
    await pagina.getByRole("button", { name: "Guardar trabajo" }).click();
    await pagina.getByText(/No se suman ni se calcula el resultado/).waitFor();
    await pagina.getByRole("button", { name: "Volver a trabajos" }).click();
    await pagina.getByRole("button", { name: /Armario demostración/ }).click();
    assert.equal(await pagina.getByLabel("Pieza o zona").inputValue(), "Puerta izquierda");
    assert.equal(await pagina.getByLabel("Incluir base sin IVA en coste real").isChecked(), true);
    const trabajoActual = await conn.collection("trabajocarpinterias").findOne({ _id: trabajo._id });
    await pagina.getByRole("link", { name: "Ver presupuesto", exact: true }).click();
    await pagina.getByRole("button", { name: "Ver todos los presupuestos" }).waitFor();
    const [conversion] = await Promise.all([
      pagina.waitForResponse((respuesta) => respuesta.url().endsWith(`/api/presupuestos/${trabajoActual.presupuesto}/facturar`)),
      pagina.getByRole("button", { name: "→ Factura" }).click(),
    ]);
    assert.equal(conversion.status(), 201);
    const factura = await conversion.json();
    await pagina.goto(`${origen}/ventas`);
    const [emision] = await Promise.all([
      pagina.waitForResponse((respuesta) => respuesta.url().endsWith(`/api/facturas-venta/${factura._id}/emitir`)),
      pagina.getByRole("button", { name: "Validar", exact: true }).click(),
    ]);
    assert.equal(emision.status(), 200);
    let intentos = 0;
    const claves = [];
    await pagina.route(`**/api/facturas-venta/${factura._id}/cobros`, async (ruta) => {
      intentos += 1;
      claves.push(ruta.request().headers()["x-idem-key"]);
      if (intentos === 1) {
        const respuesta = await ruta.fetch();
        assert.equal(respuesta.status(), 200);
        await ruta.abort("failed");
      } else {
        await ruta.continue();
      }
    });
    await pagina.goto(`${origen}/tesoreria/cobros`);
    await pagina.getByRole("button", { name: "Marcar cobrada" }).click();
    await pagina.getByRole("button", { name: "OK", exact: true }).click();
    await pagina.getByText(/No se pudo confirmar el cobro/).waitFor();
    await pagina.locator('input[type="number"]').fill("50");
    await pagina.getByRole("button", { name: "OK", exact: true }).click();
    await pagina.getByText(/Comprueba la factura antes de registrar otro cobro/).waitFor();
    assert.equal(intentos, 1);
    await pagina.evaluate(() => sessionStorage.setItem("filanex-token", `x.${btoa(JSON.stringify({ rol: "admin", sub: "usuario-prueba", db: "filanex_test_empresa_b", t: "prueba-b" }))}.x`));
    await pagina.reload();
    await pagina.getByText("Nada pendiente de cobro.").waitFor();
    assert.equal(await pagina.getByRole("button", { name: "Reintentar el cobro pendiente" }).count(), 0);
    await pagina.evaluate(() => sessionStorage.setItem("filanex-token", `x.${btoa(JSON.stringify({ rol: "admin", sub: "usuario-prueba", db: "filanex_test_empresa_a", t: "prueba-a" }))}.x`));
    await pagina.reload();
    await pagina.getByRole("button", { name: "Reintentar el cobro pendiente" }).click();
    await pagina.getByRole("button", { name: "Reintentar el cobro pendiente" }).waitFor({ state: "hidden" });
    await pagina.getByText("Nada pendiente de cobro.").waitFor();
    assert.equal(intentos, 2);
    assert.ok(claves[0]);
    assert.equal(claves[0], claves[1]);
    const cobrada = await conn.collection("facturaventas").findOne({ _id: new mongoose.Types.ObjectId(factura._id) });
    assert.equal(cobrada.cobros.length, 1);
    assert.equal(cobrada.cobros[0].importe, 121);
    await pagina.goto(`${origen}/carpinteria`);
    await pagina.getByRole("button", { name: /Armario demostración/ }).click();
    await pagina.getByText(/Cobrado 121,00.*Pendiente 0,00/).waitFor();
    await pagina.goto(`${origen}/ventas`);
    pagina.once("dialog", (dialogo) => dialogo.accept());
    const [rectificacion] = await Promise.all([
      pagina.waitForResponse((respuesta) => respuesta.url().endsWith(`/api/facturas-venta/${factura._id}/rectificativa`)),
      pagina.getByRole("button", { name: "Crear factura rectificativa (en negativo)" }).click(),
    ]);
    assert.equal(rectificacion.status(), 201);
    const rectificativa = await rectificacion.json();
    await pagina.goto(`${origen}/carpinteria`);
    await pagina.getByRole("button", { name: /Armario demostración/ }).click();
    await pagina.getByRole("link", { name: `Rectificativa ${rectificativa.serieNumero}` }).waitFor();
    assert.equal(await pagina.getByText("Pendiente de cobro: consultar en Tesorería", { exact: false }).count(), 2);
    const detalle = await (await fetch(`${origen}/api/carpinteria/trabajos/${trabajo._id}`)).json();
    assert.equal(detalle.facturas.length, 2);
    assert.ok(detalle.facturas.every((item) => item.pendienteCobro === null));
    assert.deepEqual(errores, []);
  } finally {
    if (navegador) await navegador.close();
    if (servidor) await new Promise((resolver, rechazar) => servidor.close((error) => error ? rechazar(error) : resolver()));
    if (basePropia && nombre.startsWith("filanex_test_carp_ui_") && nombre.endsWith(sufijo) && mongoose.connection.readyState === 1) await mongoose.connection.useDb(nombre).dropDatabase();
    await mongoose.disconnect();
    process.chdir(anterior);
    await fs.rm(temporal, { recursive: true, force: true });
  }
});
