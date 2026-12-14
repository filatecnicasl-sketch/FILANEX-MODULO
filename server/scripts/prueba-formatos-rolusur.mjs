import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { once } from "node:events";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import mongoose from "mongoose";
import express from "express";
import { chromium } from "playwright";
import formatos from "../src/routes/formatos.js";
import { conContexto, conexionTenant } from "../src/models/tenant.js";

const muestra = JSON.parse(await fs.readFile(process.env.FORMATOS_MUESTRA_PATH || new URL("../../scripts-tmp/rolusur-formato-prueba.json", import.meta.url), "utf8"));
assert.match(muestra.tenant, /rolusur/i);
const original = muestra.formato;
console.log(JSON.stringify({ tenant: muestra.tenant, formato: original.nombre, version: original.__v, logoEmpresa: muestra.empresa.logoUrl, imagenes: original.elements.filter(elemento => elemento.type === "image").map(elemento => ({ id: elemento.id, longitud: elemento.src?.length, tipo: elemento.src?.slice(0, 60) })) }));
if (process.argv.includes("--inspect")) process.exit(0);

const dbName = `filanex_test_rolusur_formatos_${Date.now()}`;
await mongoose.connect(process.env.TEST_MONGODB_URI || "mongodb://127.0.0.1:27019/filanex_test_formatos", { serverSelectionTimeoutMS: 10000 });
const contexto = { conn: conexionTenant(dbName), slug: "test-rolusur-formatos", dbName };
assert.ok(dbName.startsWith("filanex_test_"));
assert.notEqual(dbName, muestra.dbName);
const require = createRequire(import.meta.url);
const codigoAnterior = muestra.routerProduccion.replace('"express"', JSON.stringify(pathToFileURL(require.resolve("express")).href)).replace('"../models/Formato.js"', JSON.stringify(new URL("../src/models/Formato.js", import.meta.url).href));
const { default: formatosAntes } = await import(`data:text/javascript;base64,${Buffer.from(codigoAnterior).toString("base64")}`);
const errores = [];
const app = express();
app.use(express.json({ limit: "25mb" }));
app.use((req, res, next) => conContexto(contexto, next));
app.use("/antes", formatosAntes);
app.use("/formatos", formatos);
app.use((error, req, res, next) => { errores.push(error.name); res.status(500).json({ error: error.name }); });
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
const id = original._id;
let browser;
async function restaurar() {
  await contexto.conn.collection("formatos").deleteMany({});
  await contexto.conn.collection("formatos").insertOne({ ...original, _id: new mongoose.Types.ObjectId(id), __v: 0 });
}
async function pedir(ruta, method = "GET", body) {
  return fetch(base + ruta, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
try {
  await restaurar();
  const respuestasAntes = await Promise.all(Array.from({ length: 32 }, (_, indice) => pedir(`/antes/${id}`, "PUT", { elements: original.elements.map((elemento, posicion) => posicion === 0 ? { ...elemento, x: indice + 1 } : elemento) })));
  assert.ok(respuestasAntes.some(respuesta => respuesta.status === 500));
  assert.ok(errores.includes("VersionError"));
  console.log(`REPRODUCIDO: ${respuestasAntes.filter(respuesta => respuesta.status === 500).length}/32 guardados fallan con VersionError usando el código publicado y una copia del formato real`);
  await restaurar();
  const respuestasDespues = await Promise.all(Array.from({ length: 32 }, (_, indice) => pedir(`/formatos/${id}`, "PUT", { elements: original.elements.map((elemento, posicion) => posicion === 0 ? { ...elemento, x: indice + 1 } : elemento) })));
  assert.ok(respuestasDespues.every(respuesta => respuesta.status === 200));
  assert.equal((await (await pedir(`/formatos/${id}`)).json()).__v, 32);
  console.log("OK API corregida: 32 guardados simultáneos sin errores 500");
  await restaurar();
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const erroresConsola = [];
  page.on("pageerror", error => erroresConsola.push(error.message));
  let falloConexion = false;
  let activas = 0;
  let maximoActivas = 0;
  await page.route("**/api/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (!url.pathname.startsWith("/api/formatos")) return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    if (falloConexion && request.method() === "PUT") return route.fulfill({ status: 503, contentType: "application/json", body: '{"error":"Sin conexión simulado"}' });
    if (request.method() === "PUT") { activas += 1; maximoActivas = Math.max(maximoActivas, activas); }
    try {
      const respuesta = await fetch(base + url.pathname.replace(/^\/api/, ""), { method: request.method(), headers: { "Content-Type": "application/json" }, ...(request.postData() ? { body: request.postData() } : {}) });
      await route.fulfill({ status: respuesta.status, contentType: "application/json", body: await respuesta.text() });
    } finally { if (request.method() === "PUT") activas -= 1; }
  });
  await page.goto(process.env.TEST_FRONTEND_URL || "http://127.0.0.1:4701/");
  await page.evaluate(async () => {
    const moduloReact = await import("/node_modules/.vite/deps/react.js");
    const React = moduloReact.default ?? moduloReact;
    const moduloDom = await import("/node_modules/.vite/deps/react-dom_client.js");
    const { createRoot } = moduloDom.default ?? moduloDom;
    const { useEditorState } = await import("/src/editor/useEditorState.js");
    function EditorPrueba() {
      const editor = useEditorState();
      window.__editor = editor;
      return React.createElement("div", { id: "estado-prueba", role: editor.error ? "alert" : "status" }, editor.error ?? (editor.saving ? "Guardando" : "Guardado"));
    }
    document.getElementById("root")?.remove();
    const container = document.createElement("div"); document.body.appendChild(container);
    window.__rootPrueba = createRoot(container); window.__rootPrueba.render(React.createElement(EditorPrueba));
  });
  await page.waitForFunction(() => window.__editor && !window.__editor.loading);
  await page.evaluate(() => { for (let indice = 0; indice < 32; indice++) window.__editor.updateElement(window.__editor.template.elements[0].id, { x: indice + 1 }); });
  await page.waitForFunction(() => !window.__editor.saving && !window.__editor.error);
  assert.equal(maximoActivas, 1);
  let reabierto = await (await pedir(`/formatos/${id}`)).json();
  assert.equal(reabierto.elements[0].x, 32);
  assert.deepEqual(reabierto.elements.filter(elemento => elemento.type === "image").map(elemento => elemento.src), original.elements.filter(elemento => elemento.type === "image").map(elemento => elemento.src));
  await page.evaluate(async () => { const storage = await import("/src/editor/storage.js"); window.__reabierto = (await storage.loadTemplates())[0]; });
  assert.equal(await page.evaluate(() => window.__reabierto.elements[0].x), 32);
  console.log("OK navegador: 32 cambios rápidos se guardan en orden; al reabrir se conservan posiciones e imágenes originales");
  falloConexion = true;
  await page.evaluate(() => window.__editor.renameTemplate("Copia con fallo simulado"));
  await page.locator("#estado-prueba").filter({ hasText: "No guardado en el servidor" }).waitFor();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("nexospro-formatos-v1")).find(item => item.id === window.__editor.template.id).name), "Copia con fallo simulado");
  falloConexion = false;
  await page.evaluate(() => window.__editor.renameTemplate("Copia recuperada"));
  await page.waitForFunction(() => !window.__editor.saving && !window.__editor.error);
  reabierto = await (await pedir(`/formatos/${id}`)).json();
  assert.equal(reabierto.nombre, "Copia recuperada");
  const conflicto = await Promise.all(["Otra sesión A", "Otra sesión B"].map(nombre => pedir(`/formatos/${id}`, "PUT", { nombre, version: reabierto.__v })));
  assert.deepEqual(conflicto.map(respuesta => respuesta.status).sort(), [200, 409]);
  assert.deepEqual(erroresConsola, []);
  await page.evaluate(async () => {
    const moduloReact = await import("/node_modules/.vite/deps/react.js");
    const React = moduloReact.default ?? moduloReact;
    const { ElementContent } = await import("/src/editor/ElementContent.jsx");
    const imagenes = window.__reabierto.elements.filter(elemento => elemento.type === "image");
    window.__rootPrueba.render(React.createElement("div", { "data-logo-prueba": true }, ...imagenes.map(elemento => React.createElement("div", { key: elemento.id, style: { width: "300px", height: "200px" } }, React.createElement(ElementContent, { el: elemento, variant: "print", zoom: 1 })))));
  });
  await page.waitForFunction(() => {
    const imagenes = [...document.querySelectorAll("[data-logo-prueba] img")];
    return imagenes.length > 0 && imagenes.every(imagen => imagen.complete && imagen.naturalWidth > 0 && imagen.naturalHeight > 0);
  });
  console.log("OK logo real: imagen conservada tras guardar y reabrir, y cargada en el componente de impresión");
  console.log("OK: fallo de conexión visible, copia local recuperable, reintento correcto y conflicto entre sesiones controlado (200/409)");
  console.log(`RESULTADO: pruebas completadas en ${dbName}; sin escrituras en ${muestra.dbName}`);
} finally {
  await browser?.close();
  await contexto.conn.dropDatabase();
  await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
}
