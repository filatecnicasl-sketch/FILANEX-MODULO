import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import express from "express";
import mongoose from "mongoose";
import { chromium } from "playwright";
import { conexionTenant, conContexto } from "../src/models/tenant.js";
import "../src/models/Cliente.js";
import "../src/models/Empresa.js";
import "../src/models/Proveedor.js";
import articulos from "../src/routes/articulos.js";
import albaranes from "../src/routes/albaranes-venta.js";

const uri = process.env.TEST_MONGODB_URI;
const dist = fileURLToPath(new URL("../../client/dist/", import.meta.url));

test("el albarán encuentra, identifica y conserva el artículo de catálogo", { skip: !uri, timeout: 45000 }, async () => {
  const url = new URL(uri);
  assert.equal(url.origin, "null");
  assert.equal(url.host, "127.0.0.1:27019");
  assert.equal(url.username + url.password + url.search, "");
  const dbName = `filanex_test_albaran_${randomUUID().replaceAll("-", "")}`;
  let servidor;
  let navegador;
  let conn;
  try {
    await mongoose.connect(`mongodb://127.0.0.1:27019/${dbName}`, { serverSelectionTimeoutMS: 3000 });
    conn = conexionTenant(dbName);
    const contexto = { conn, dbName, slug: dbName };
    const empresa = { nombre: "Empresa de prueba" };
    await conn.collection("empresas").insertOne(empresa);
    const cliente = { nombre: "Cliente de prueba", nif: "12345678Z" };
    await conn.collection("clientes").insertOne(cliente);
    const catalogo = conn.collection("articulos");
    await catalogo.insertMany(Array.from({ length: 320 }, (_, indice) => ({ descripcion: `Accesorio ${indice}`, codigo: `ACC-${indice}` })));
    await catalogo.insertMany(Array.from({ length: 35 }, (_, indice) => ({
      descripcion: `Compatible RICOH ${String(indice + 1).padStart(2, "0")} — Tóner negro para Aficio, referencia larga visible al seleccionar`,
      codigo: `ART-PRUEBA-${indice + 1}`, tipo: "mercancia", stock: 10, precioVenta: 19.5, iva: 10,
    })));
    await catalogo.insertOne({ descripcion: "Toner azul", codigo: "ART-AZUL" });

    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.contextoEmpresa = contexto; conContexto(contexto, next); });
    app.get("/api/empresa", (req, res) => res.json(empresa));
    app.get("/api/auth/me", (req, res) => res.json({ nombre: "Prueba", rol: "admin", permisos: null }));
    app.get("/api/clientes", (req, res) => res.json([cliente]));
    app.use("/api/articulos", articulos);
    app.use("/api/albaranes-venta", albaranes);
    app.use("/api", (req, res) => res.json([]));
    app.use(express.static(dist));
    app.get("*", (req, res) => res.sendFile("index.html", { root: dist }));
    app.use((error, req, res, next) => res.status(500).json({ error: error.message }));
    servidor = await new Promise((resolver) => { const instancia = app.listen(0, "127.0.0.1", () => resolver(instancia)); });
    const origen = `http://127.0.0.1:${servidor.address().port}`;
    const buscar = async (q, pagina) => {
      const respuesta = await fetch(`${origen}/api/articulos/buscar?${new URLSearchParams({ q, pagina })}`);
      const datos = await respuesta.json();
      assert.equal(respuesta.status, 200, JSON.stringify(datos));
      return datos;
    };
    assert.equal((await buscar("negro", 1)).articulos.length, 30);
    const segunda = await buscar("NEGRO  ricoh toner", 2);
    assert.equal(segunda.articulos.length, 5);
    assert.equal(segunda.hayMas, false);
    assert.equal((await buscar(".*", 1)).articulos.length, 0);
    assert.equal((await buscar("ART-PRUEBA-35", 1)).articulos[0].codigo, "ART-PRUEBA-35");

    navegador = await chromium.launch({ headless: true });
    const pagina = await navegador.newPage({ viewport: { width: 900, height: 650 } });
    pagina.setDefaultTimeout(8000);
    await pagina.route("**/*", (ruta) => new URL(ruta.request().url()).origin === origen ? ruta.continue() : ruta.abort());
    await pagina.addInitScript((db) => {
      sessionStorage.setItem("filanex-token", `x.${btoa(JSON.stringify({ sub: "prueba", rol: "admin", db, t: db }))}.x`);
    }, dbName);
    await pagina.goto(`${origen}/albaranes`);
    await pagina.getByRole("button", { name: "Nuevo albarán" }).click();
    await pagina.getByPlaceholder(/Buscar cliente por nombre/).fill(cliente.nombre);
    await pagina.getByRole("button", { name: /Cliente de prueba/ }).click();
    await pagina.getByRole("button", { name: "Buscar artículo" }).click();
    const descripcion = pagina.getByLabel("Descripción o artículo de la línea");
    assert.equal(await descripcion.evaluate((el) => el === document.activeElement), true);
    await descripcion.fill("negro");
    await pagina.getByRole("button", { name: "Más resultados" }).click();
    const primera = pagina.getByRole("listbox", { name: "Artículos encontrados" }).getByRole("option").first();
    await primera.waitFor();
    assert.match(await primera.textContent(), /ART-PRUEBA-31/);
    await descripcion.press("ArrowDown");
    assert.equal(await primera.getAttribute("aria-selected"), "true");
    await descripcion.press("Enter");
    await pagina.getByText("Artículo vinculado: ART-PRUEBA-31").waitFor();

    await descripcion.fill("art-prueba-35");
    const ultimo = pagina.getByRole("option", { name: /ART-PRUEBA-35/ });
    await ultimo.click();
    await pagina.getByText("Artículo vinculado: ART-PRUEBA-35").waitFor();
    await pagina.getByRole("button", { name: "Guardar", exact: true }).click();
    await pagina.getByTitle("Editar albarán").click();
    await pagina.getByText("Artículo vinculado al catálogo").waitFor();
    assert.match(await descripcion.inputValue(), /Compatible RICOH 35/);
    await pagina.getByPlaceholder("Uds.").fill("2");
    await pagina.getByRole("button", { name: "Guardar", exact: true }).click();
    await pagina.getByText("Artículo vinculado al catálogo").waitFor({ state: "hidden" });
    const articulo = await catalogo.findOne({ codigo: "ART-PRUEBA-35" });
    const guardado = await conn.collection("albaranventas").findOne();
    assert.equal(String(guardado.lineas[0].articulo), String(articulo._id));
    assert.equal(guardado.lineas[0].precioUnitario, 19.5);
    assert.equal(guardado.lineas[0].iva, 10);
    assert.equal(articulo.stock, 8);
  } finally {
    await navegador?.close();
    await new Promise((resolver) => servidor ? servidor.close(resolver) : resolver());
    await conn?.dropDatabase();
    await mongoose.disconnect();
  }
});
