import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";

const url = process.env.CARPINTERIA_TEST_URL;

test("interfaz de trabajos: crear, editar, vaciar y reabrir con API simulada", { skip: !url }, async () => {
  const navegador = await chromium.launch({ headless: true });
  let trabajo = null;
  let falloConexion = false;
  try {
    const pagina = await navegador.newPage();
    pagina.setDefaultTimeout(5000);
    pagina.on("pageerror", (error) => console.error("Error de interfaz:", error.message));
    await pagina.addInitScript(() => sessionStorage.setItem("filanex-token", `x.${btoa(JSON.stringify({ rol: "admin" }))}.x`));
    await pagina.route("**/api/**", async (ruta) => {
      const peticion = ruta.request();
      const direccion = new URL(peticion.url());
      if (falloConexion && direccion.pathname.startsWith("/api/carpinteria/trabajos") && peticion.method() === "PUT") return ruta.abort("failed");
      let datos = [];
      let estado = 200;
      if (direccion.pathname === "/api/empresa") datos = { nombre: "Empresa de prueba", modulos: ["carpinteria"] };
      else if (direccion.pathname === "/api/auth/me") datos = { nombre: "Prueba", rol: "admin" };
      else if (direccion.pathname === "/api/clientes") datos = [{ _id: "111111111111111111111111", nombre: "Cliente de prueba", nif: "12345678Z" }];
      else if (direccion.pathname === "/api/carpinteria/trabajos" && peticion.method() === "POST") {
        trabajo = { ...peticion.postDataJSON(), _id: "222222222222222222222222", __v: 0, documentos: [] };
        datos = trabajo;
        estado = 201;
      } else if (direccion.pathname === "/api/carpinteria/trabajos" && peticion.method() === "GET") {
        datos = trabajo ? [{ ...trabajo, cliente: { _id: trabajo.cliente, nombre: "Cliente de prueba" } }] : [];
      } else if (direccion.pathname === "/api/carpinteria/trabajos/222222222222222222222222" && peticion.method() === "PUT") {
        trabajo = { ...trabajo, ...peticion.postDataJSON(), __v: trabajo.__v + 1 };
        datos = trabajo;
      } else if (direccion.pathname === "/api/carpinteria/trabajos/222222222222222222222222") {
        datos = { ...trabajo, cliente: { _id: trabajo.cliente, nombre: "Cliente de prueba" }, resumenCostes: { previsto: { totalConocido: 0, lineasPendientes: 0 }, real: { totalConocido: 0, lineasPendientes: 0, completo: false } } };
      }
      await ruta.fulfill({ status: estado, contentType: "application/json", body: JSON.stringify(datos) });
    });
    await pagina.goto(new URL("/carpinteria", url).href);
    await pagina.getByRole("button", { name: "Nuevo trabajo" }).click();
    await pagina.getByPlaceholder("Busca por nombre, NIF o número de cliente").fill("Cliente de prueba");
    await pagina.getByRole("button", { name: /Cliente de prueba/ }).click();
    await pagina.getByLabel("Trabajo", { exact: true }).fill("Armario de ejemplo");
    await pagina.getByLabel("Descripción", { exact: true }).first().fill("Descripción inicial");
    await pagina.getByRole("button", { name: "Añadir pieza" }).click();
    await pagina.getByLabel("Pieza o zona").fill("Puerta izquierda");
    await pagina.getByRole("button", { name: "Guardar trabajo" }).click();
    await pagina.getByText("Costes previstos conocidos:").waitFor();
    assert.equal(trabajo.titulo, "Armario de ejemplo");
    assert.equal(trabajo.medidas[0].nombre, "Puerta izquierda");
    await pagina.locator("label").filter({ hasText: /^Descripción/ }).locator("textarea").first().fill("");
    falloConexion = true;
    await pagina.getByRole("button", { name: "Guardar trabajo" }).click();
    await pagina.getByRole("alert").waitFor().catch(async (error) => { console.log(await pagina.locator("body").innerText()); throw error; });
    assert.equal(trabajo.descripcion, "Descripción inicial");
    assert.equal(await pagina.locator("label").filter({ hasText: /^Descripción/ }).locator("textarea").first().inputValue(), "");
    falloConexion = false;
    await pagina.getByRole("button", { name: "Guardar trabajo" }).click();
    await pagina.getByRole("button", { name: "Volver a trabajos" }).click();
    await pagina.getByRole("button", { name: /Armario de ejemplo/ }).click();
    assert.equal(await pagina.getByLabel("Descripción", { exact: true }).first().inputValue(), "");
    assert.equal(await pagina.getByLabel("Pieza o zona").inputValue(), "Puerta izquierda");
  } finally {
    await navegador.close();
  }
});
