import assert from "node:assert/strict";
import { chromium } from "playwright";

export async function verificarUiTaller(base, ordenId, vehiculoAnterior, otroVehiculo, pedir) {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    page.on("dialog", dialog => dialog.dismiss());
    let falloFormato = false;
    await page.route("**/api/**", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const ruta = url.pathname.replace(/^\/api/, "");
      if (!["/taller", "/clientes", "/formatos"].some(prefijo => ruta.startsWith(prefijo))) {
        await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
        return;
      }
      if (falloFormato && ruta.startsWith("/formatos") && request.method() !== "GET") {
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Fallo simulado de conexión" }) });
        return;
      }
      const respuesta = await fetch(base + ruta + url.search, { method: request.method(), headers: { "Content-Type": "application/json" }, ...(request.postData() ? { body: request.postData() } : {}) });
      await route.fulfill({ status: respuesta.status, contentType: "application/json", body: await respuesta.text() });
    });
    await page.goto("http://127.0.0.1:5173/");
    async function montar() {
      const orden = (await pedir("/taller/ordenes")).find(item => item._id === ordenId);
      await page.evaluate(async orden => {
        const moduloReact = await import("/node_modules/.vite/deps/react.js");
        const React = moduloReact.default ?? moduloReact;
        const moduloDom = await import("/node_modules/.vite/deps/react-dom_client.js");
        const { createRoot } = moduloDom.default ?? moduloDom;
        const { default: FormOrden } = await import("/src/pages/taller/FormOrden.jsx");
        window.__rootPrueba?.unmount();
        document.getElementById("root")?.remove();
        document.getElementById("prueba-ui")?.remove();
        const container = document.createElement("div");
        container.id = "prueba-ui";
        document.body.appendChild(container);
        window.__guardada = null;
        window.__cerrada = false;
        window.__rootPrueba = createRoot(container);
        window.__rootPrueba.render(React.createElement(FormOrden, { orden, onCerrar: () => { window.__cerrada = true; }, onGuardada: datos => { window.__guardada = datos; } }));
      }, orden);
      await page.getByPlaceholder("Buscar por matrícula…").waitFor();
      await page.waitForFunction(() => document.querySelector('input[placeholder="Buscar por matrícula…"]').value.length > 0);
    }
    const campo = texto => page.locator("#prueba-ui label").filter({ hasText: texto }).locator("..").locator("input, textarea").first();
    await montar();
    await page.getByPlaceholder("Escribe todas las líneas que necesites: el campo crece solo").fill("");
    await page.getByPlaceholder("No salen en los impresos").fill("");
    await campo("KM").fill("");
    await campo("Entrega estimada").fill("");
    await page.getByRole("button", { name: "Guardar cambios", exact: true }).click();
    await page.waitForFunction(() => window.__guardada !== null);
    assert.equal(await page.evaluate(() => window.__cerrada), false);
    await montar();
    assert.equal(await page.getByPlaceholder("No salen en los impresos").inputValue(), "");
    assert.equal(await campo("KM").inputValue(), "");
    const motivo = page.getByPlaceholder("Escribe todas las líneas que necesites: el campo crece solo");
    await motivo.fill("Texto que seleccionar y borrar sin cerrar");
    await motivo.selectText();
    await page.keyboard.press("Backspace");
    assert.equal(await page.evaluate(() => window.__cerrada), false);
    const cliente = page.getByPlaceholder("Buscar cliente por nombre, NIF, teléfono o matrícula…");
    await cliente.fill(vehiculoAnterior.matricula);
    await page.getByRole("button", { name: /Cliente de prueba/ }).click();
    assert.equal(await cliente.inputValue(), "Cliente de prueba");
    await page.getByPlaceholder("Buscar por matrícula…").fill(otroVehiculo.matricula);
    await page.getByRole("button", { name: new RegExp(otroVehiculo.matricula) }).click();
    await motivo.fill("Trabajo desde formulario real");
    await page.getByRole("button", { name: "Guardar cambios", exact: true }).click();
    await page.waitForFunction(() => window.__guardada !== null);
    const guardada = await page.evaluate(() => window.__guardada);
    assert.equal(guardada.vehiculo, otroVehiculo._id);
    assert.equal(guardada.matricula, otroVehiculo.matricula);
    await montar();
    assert.equal(await motivo.inputValue(), "Trabajo desde formulario real");
    await page.getByTitle("Crear cliente nuevo sin salir del documento").click();
    await page.getByPlaceholder("Nombre / Razón social *").fill("Alta a medias");
    await page.getByRole("button", { name: "Guardar cambios", exact: true }).click();
    await page.getByText("Termina de crear el cliente con «Crear y seleccionar» antes de guardar la orden.", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.__guardada), null);
    console.log("OK UI real + API + BD: vaciar, guardar, reabrir, seleccionar/borrar texto, buscar matrícula, cambiar vehículo y bloquear alta incompleta");
    await page.getByPlaceholder("Nombre / Razón social *").fill("Cliente de prueba");
    await page.getByPlaceholder("NIF / CIF *", { exact: true }).fill("00000000T");
    const archivo = { name: "documento-prueba.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\nDocumento de prueba aislada") };
    await page.locator('#prueba-ui input[type="file"]').setInputFiles(archivo);
    await page.getByRole("button", { name: "Crear y seleccionar", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "Revisa las fichas antes de continuar" }).waitFor();
    assert.equal(await page.getByPlaceholder("Nombre / Razón social *").inputValue(), "Cliente de prueba");
    assert.equal(await page.getByText("documento-prueba.pdf", { exact: true }).count(), 1);
    assert.equal(await page.getByRole("button", { name: "Seleccionar esta ficha sin crear otra", exact: true }).count(), 1);
    await page.getByTitle("Quitar documento").click();
    await page.getByRole("button", { name: "Seleccionar esta ficha sin crear otra", exact: true }).click();
    assert.equal(await cliente.inputValue(), "Cliente de prueba");
    assert.equal(await page.evaluate(() => window.__guardada), null);
    console.log("OK UI duplicados: conflicto visible, ficha identificada, nombre y PDF conservados y selección sin duplicar ni guardar la orden");
    const formato = await pedir("/formatos", "POST", { nombre: "Cola UI", tipoDocumento: "parte-taller", elements: [] }, 201);
    const resultadoCola = await page.evaluate(async id => {
      const storage = await import("/src/editor/storage.js");
      const actual = (await storage.loadTemplates()).find(item => item.id === id);
      await Promise.all(Array.from({ length: 24 }, (_, indice) => storage.saveTemplate({ ...actual, name: `Cambio ${indice}`, elements: [{ id: "texto", type: "text", text: `Contenido ${indice}` }] })));
      return (await storage.loadTemplates()).find(item => item.id === id);
    }, formato._id);
    assert.equal(resultadoCola.name, "Cambio 23");
    assert.equal(resultadoCola.elements[0].text, "Contenido 23");
    assert.equal(resultadoCola.version, 24);
    falloFormato = true;
    const fallo = await page.evaluate(async formato => {
      const storage = await import("/src/editor/storage.js");
      const errores = [];
      for (const operacion of [() => storage.saveTemplate({ ...formato, name: "Copia recuperable" }), () => storage.deleteTemplateRemote(formato.id)]) {
        try { await operacion(); } catch (error) { errores.push(error.message); }
      }
      return { errores, copia: JSON.parse(localStorage.getItem("nexospro-formatos-v1") || "[]").find(item => item.id === formato.id)?.name };
    }, resultadoCola);
    assert.equal(fallo.errores.length, 2);
    assert.ok(fallo.errores[0].includes("No guardado en el servidor"));
    assert.equal(fallo.copia, "Copia recuperable");
    falloFormato = false;
    await page.evaluate(async formato => {
      const storage = await import("/src/editor/storage.js");
      await storage.saveTemplate({ ...formato, name: "Recuperado en servidor" });
    }, resultadoCola);
    assert.equal((await pedir(`/formatos/${formato._id}`)).nombre, "Recuperado en servidor");
    await page.evaluate(async () => {
      const moduloReact = await import("/node_modules/.vite/deps/react.js");
      const React = moduloReact.default ?? moduloReact;
      const { useEditorState } = await import("/src/editor/useEditorState.js");
      function EditorPrueba() {
        const editor = useEditorState();
        window.__editor = editor;
        return React.createElement("div", { role: editor.error ? "alert" : "status" }, editor.error ?? (editor.saving ? "Guardando" : "Guardado"));
      }
      window.__rootPrueba.render(React.createElement(EditorPrueba));
    });
    await page.waitForFunction(() => window.__editor && !window.__editor.loading);
    await page.evaluate(() => {
      for (let indice = 0; indice < 12; indice += 1) window.__editor.renameTemplate(`Estado ${indice}`);
    });
    await page.waitForFunction(() => !window.__editor.saving && window.__editor.template.name === "Estado 11");
    assert.equal((await pedir(`/formatos/${formato._id}`)).nombre, "Estado 11");
    falloFormato = true;
    await page.evaluate(() => window.__editor.renameTemplate("Cambio sin conexión"));
    await page.getByRole("alert").filter({ hasText: "No guardado en el servidor" }).waitFor();
    assert.equal((await pedir(`/formatos/${formato._id}`)).nombre, "Estado 11");
    falloFormato = false;
    await page.evaluate(() => window.__editor.renameTemplate("Estado recuperado"));
    await page.waitForFunction(() => !window.__editor.saving && !window.__editor.error);
    assert.equal((await pedir(`/formatos/${formato._id}`)).nombre, "Estado recuperado");
    console.log("OK editor real: cambios rápidos no se revierten; estado de error visible y reintento guardado");
    console.log("OK formatos UI: 24 cambios rápidos conservan el último; fallo de guardar/borrar visible, copia local y reintento correcto");
    await page.close();
  } finally { await browser.close(); }
}
