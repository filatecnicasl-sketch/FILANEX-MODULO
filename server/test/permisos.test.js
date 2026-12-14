import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { resolve } from "node:path";
import { test } from "node:test";
import express from "express";
import mongoose from "mongoose";
import { chromium } from "playwright";
import api from "../src/routes/index.js";
import uploads from "../src/routes/uploads.js";
import Cuenta from "../src/models/plataforma/Cuenta.js";
import Tenant from "../src/models/plataforma/Tenant.js";
import { hashContrasena } from "../src/routes/usuarios.js";

test("permisos por cuenta: casilleros, Taller y revocación con la sesión abierta", { skip: process.env.TEST_PERMISOS !== "1" }, async () => {
  const bd = `filanex_test_permisos_${randomUUID().replaceAll("-", "")}`;
  const password = randomBytes(16).toString("hex");
  process.env.JWT_SECRET = randomBytes(32).toString("hex");
  await mongoose.connect(`mongodb://127.0.0.1:27019/${bd}`, { serverSelectionTimeoutMS: 4000 });
  const negocio = mongoose.connection.useDb(`${bd}_demo`);
  const ajena = mongoose.connection.useDb(`${bd}_ajena`);
  const app = express();
  const dist = resolve(import.meta.dirname, "../../client/dist");
  app.use(express.json());
  app.use("/api", api);
  app.use(uploads);
  app.use(express.static(dist));
  app.get("*", (_, res) => res.sendFile(resolve(dist, "index.html")));
  const servidor = app.listen(0, "127.0.0.1");
  await once(servidor, "listening");
  const origen = `http://127.0.0.1:${servidor.address().port}`;
  let navegador;
  async function pedir(ruta, token, estado, method = "GET", datos) {
    const respuesta = await fetch(origen + ruta, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: datos === undefined ? undefined : JSON.stringify(datos),
    });
    const contenido = await respuesta.json().catch(() => null);
    assert.equal(respuesta.status, estado, `${method} ${ruta}: ${JSON.stringify(contenido)}`);
    return contenido;
  }
  try {
    const adminEmail = "admin@example.invalid";
    const operarioEmail = "operario@example.invalid";
    const empresa = await Tenant.create({ slug: "demo-permisos", nombre: "Demo permisos", dbName: negocio.name, modulos: ["taller"] });
    const otra = await Tenant.create({ slug: "ajena-prueba", nombre: "Ajena permisos", dbName: ajena.name });
    const cuentaAjena = await Cuenta.create({ tenant: otra._id, nombre: "Ajena", email: "ajena@example.invalid", passwordHash: hashContrasena(password) });
    await Cuenta.create({ tenant: empresa._id, nombre: "Admin", email: adminEmail, passwordHash: hashContrasena(password), rol: "admin" });
    await negocio.collection("empresas").insertOne({ nombre: "Demo permisos", modulos: ["taller"], moduloInicio: "taller", sepa: { iban: "ES123" } });
    await negocio.collection("clientes").insertOne({ nombre: "Cliente ficticio", iban: "ES456" });
    const { token: admin } = await pedir("/api/auth/login", null, 200, "POST", { email: adminEmail, password });
    const usuario = { nombre: "Operario", email: operarioEmail, password, rol: "usuario" };
    const creado = await pedir("/api/usuarios", admin, 201, "POST", usuario);
    assert.deepEqual(creado.permisos, []);
    const { token: operario } = await pedir("/api/auth/login", null, 200, "POST", { email: operarioEmail, password });
    await pedir("/api/taller/ordenes", operario, 403);
    await pedir(`/api/usuarios/${cuentaAjena._id}`, admin, 404, "PUT", { ...usuario, permisos: ["taller"] });

    navegador = await chromium.launch();
    async function abrir(token, ruta) {
      const pagina = await navegador.newPage({ serviceWorkers: "block" });
      await pagina.addInitScript((sesion) => sessionStorage.setItem("filanex-token", sesion), token);
      await pagina.goto(origen + ruta);
      return pagina;
    }
    const administracion = await abrir(admin, "/usuarios");
    const fila = administracion.getByRole("row").filter({ hasText: operarioEmail });
    const editar = () => fila.getByRole("button", { name: /editar/i }).click({ timeout: 10000 });
    const taller = administracion.getByRole("checkbox", { name: "Taller", exact: true });
    const guardar = () => administracion.getByRole("button", { name: "Guardar", exact: true }).click();
    await editar();
    await taller.check();
    await guardar();
    await fila.getByText(/1 sección/).waitFor();
    await editar();
    assert.ok(await taller.isChecked());
    await administracion.getByRole("button", { name: "Cancelar", exact: true }).click();
    assert.deepEqual((await pedir("/api/auth/me", operario, 200)).permisos, ["taller"]);

    const paginaOperario = await abrir(operario, "/taller/ordenes");
    await paginaOperario.getByRole("button", { name: /nueva orden/i }).waitFor({ timeout: 12000 });
    assert.equal(await paginaOperario.getByText("Tesorería", { exact: true }).count(), 0);
    await paginaOperario.goto(origen + "/ventas");
    await paginaOperario.getByRole("heading", { name: "No tienes acceso a esta sección" }).waitFor();
    for (const ruta of ["/api/facturas-venta", "/api/resumen", "/api/usuarios", "/api/empresa/series", "/api/documentos/factura-venta/1/pdf", "/uploads/demo-permisos/extractos/prueba.pdf"]) await pedir(ruta, operario, 403);
    await pedir("/api/taller/ordenes/1/facturar", operario, 403, "POST", {});
    const [cliente] = await pedir("/api/clientes?completo=1", operario, 200);
    assert.ok(cliente._id);
    assert.equal(cliente.iban, undefined);
    assert.equal((await pedir("/api/empresa", operario, 200)).sepa, undefined);
    const cita = await pedir("/api/taller/citas", operario, 201, "POST", { fecha: "2026-12-11", hora: "10:00", contacto: "Cita ficticia", telefono: "600123456", matricula: "1234XYZ" });
    assert.ok((await pedir("/api/taller/citas", operario, 200)).some((actual) => actual._id === cita._id));
    await editar();
    await taller.uncheck();
    await guardar();
    await fila.getByText("Sin acceso a secciones").waitFor();
    await pedir("/api/taller/citas", operario, 403);
  } finally {
    await navegador?.close();
    servidor.closeAllConnections();
    await new Promise((terminado) => servidor.close(terminado));
    await mongoose.disconnect();
  }
});
