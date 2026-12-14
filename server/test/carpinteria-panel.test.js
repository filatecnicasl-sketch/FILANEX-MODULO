import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import express from "express";
import { chromium } from "playwright";

const dist = fileURLToPath(new URL("../../client/dist/", import.meta.url));
const trabajos = [
  { _id: "armario", titulo: "Armario atrasado", estado: "fabricacion", fechaPrevista: "2025-01-09" },
  { _id: "puerta", titulo: "Puerta pendiente", estado: "pendiente_montaje", fechaPrevista: "2025-01-10" },
  { _id: "estante", titulo: "Estante previsto", estado: "aceptado", fechaPrevista: "2025-01-12" },
  { _id: "mesa", titulo: "Mesa terminada", estado: "terminado", fechaPrevista: "2025-01-08" },
  { _id: "barra", titulo: "Barra archivada", archivado: true, estado: "fabricacion", fechaPrevista: "2025-01-07" },
  { _id: "mostrador", titulo: "Mostrador sin fecha", estado: "pendiente_presupuesto" },
].map((item) => ({ cliente: { _id: "cliente", nombre: "Cliente de prueba" }, ...item }));

test("el panel resume trabajos, distingue fechas y abre las fichas", { timeout: 25000 }, async () => {
  const app = express();
  app.get("/api/empresa", (req, res) => res.json({ nombre: "Empresa de prueba", modulos: ["carpinteria"] }));
  app.get("/api/auth/me", (req, res) => res.json({ nombre: "Prueba", rol: "admin", permisos: null }));
  app.get("/api/carpinteria/trabajos", (req, res) => res.json(trabajos.filter((item) => req.query.archivados === "1" || !item.archivado)));
  app.get("/api/carpinteria/trabajos/:id", (req, res) => res.json({ medidas: [], materiales: [], costes: [], documentos: [], ...trabajos.find((item) => item._id === req.params.id) }));
  app.use("/api", (req, res) => res.json([]));
  app.use(express.static(dist));
  app.get("/carpinteria", (req, res) => res.sendFile("index.html", { root: dist }));
  const servidor = await new Promise((resolver) => { const instancia = app.listen(0, "127.0.0.1", () => resolver(instancia)); });
  let navegador;
  try {
    navegador = await chromium.launch();
    const pagina = await navegador.newPage({ viewport: { width: 390, height: 780 }, timezoneId: "Europe/Madrid" });
    pagina.setDefaultTimeout(5000);
    const origen = `http://127.0.0.1:${servidor.address().port}`;
    await pagina.route("**/*", (ruta) => new URL(ruta.request().url()).origin === origen ? ruta.continue() : ruta.abort());
    await pagina.clock.setFixedTime(new Date("2025-01-09T23:30:00Z"));
    await pagina.addInitScript(() => sessionStorage.setItem("filanex-token", `x.${btoa(JSON.stringify({ rol: "admin" }))}.x`));
    await pagina.goto(`${origen}/carpinteria`);
    const panel = pagina.getByRole("region", { name: "Panel de carpintería" });
    const total = panel.getByRole("button", { name: /^5 Total sin archivar$/ });
    await total.waitFor();
    await panel.getByRole("heading", { name: "Trabajos atrasados (1)" }).waitFor();
    await panel.getByRole("heading", { name: "Próximas fechas previstas (2)" }).waitFor();
    assert.deepEqual(await panel.locator("time").evaluateAll((fechas) => fechas.map((fecha) => fecha.dateTime)), ["2025-01-09", "2025-01-10", "2025-01-12"]);
    await pagina.getByLabel("Ver archivados").check();
    await pagina.getByRole("button", { name: /Barra archivada/ }).waitFor();
    await total.waitFor();
    const fabricacion = panel.getByRole("button", { name: "1 En fabricación" });
    await fabricacion.click();
    assert.equal(await fabricacion.getAttribute("aria-pressed"), "true");
    await pagina.getByRole("button", { name: /Mesa terminada/ }).waitFor({ state: "hidden" });
    await panel.getByRole("button", { name: /Puerta pendiente/ }).click();
    assert.equal(await pagina.getByLabel("Trabajo", { exact: true }).inputValue(), "Puerta pendiente");
    await pagina.getByRole("button", { name: "Volver a trabajos" }).click();
    await total.waitFor();
  } finally {
    await navegador?.close();
    await new Promise((resolver) => servidor.close(resolver));
  }
});
