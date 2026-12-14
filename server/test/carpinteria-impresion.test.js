import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { chromium } from "playwright";

const ejecutar = promisify(execFile);

test("la hoja de fabricación imprime muchas piezas y textos largos en PDF", async () => {
  const temporal = await fs.mkdtemp(path.join(os.tmpdir(), "carpinteria-impresion-"));
  const navegador = await chromium.launch({ headless: true });
  try {
    const pagina = await navegador.newPage();
    await pagina.setContent("<!doctype html><html><head></head><body></body></html>");
    const fuente = await fs.readFile(new URL("../../client/src/utils/imprimir-carpinteria.js", import.meta.url), "utf8");
    const resultado = await pagina.evaluate(async (codigo) => {
      const agregar = document.body.append.bind(document.body);
      document.body.append = (...elementos) => {
        agregar(...elementos);
        for (const elemento of elementos) if (elemento.tagName === "IFRAME") elemento.contentWindow.print = () => {};
      };
      const url = URL.createObjectURL(new Blob([codigo], { type: "text/javascript" }));
      const { imprimirCarpinteria } = await import(url);
      imprimirCarpinteria({ titulo: "ARMARIO DE PRUEBA", descripcion: "Descripción larga " + "madera resistente ".repeat(120), medidas: Array.from({ length: 90 }, (_, indice) => ({ nombre: `PIEZA ${String(indice + 1).padStart(3, "0")}`, ancho: 650, alto: 2200, unidad: "mm", cantidad: 1, notas: "Comprobar medidas en obra" })), materiales: [{ descripcion: "TABLERO FINAL", cantidadPrevista: 4, unidad: "ud", pendientePedido: true }], notasFabricacion: "INSTRUCCION FINAL DE FABRICACION", notasMontaje: "INSTRUCCION FINAL DE MONTAJE" }, { nombre: "CLIENTE DE PRUEBA" });
      const documento = document.querySelector("iframe").contentDocument;
      return { html: documento.documentElement.outerHTML, texto: documento.body.innerText };
    }, fuente);
    assert.match(resultado.texto, /PIEZA 001/);
    assert.match(resultado.texto, /PIEZA 090/);
    assert.match(resultado.texto, /INSTRUCCION FINAL DE MONTAJE/);
    const impresion = await navegador.newPage();
    await impresion.setContent(resultado.html);
    await impresion.emulateMedia({ media: "print" });
    const archivo = path.join(temporal, "hoja.pdf");
    await impresion.pdf({ path: archivo, format: "A4", printBackground: true, preferCSSPageSize: true });
    const { stdout } = await ejecutar("pdftotext", ["-raw", archivo, "-"]);
    assert.match(stdout, /PIEZA 001/);
    assert.match(stdout, /PIEZA 090/);
    assert.match(stdout, /TABLERO\s+FINAL/);
    assert.match(stdout, /INSTRUCCION\s+FINAL\s+DE\s+MONTAJE/);
    const paginas = stdout.split("\f");
    if (!paginas.at(-1).trim()) paginas.pop();
    assert.ok(paginas.length > 1);
    assert.ok(paginas.every((paginaPDF) => paginaPDF.trim()), "No debe haber páginas vacías");
  } finally {
    await navegador.close();
    await fs.rm(temporal, { recursive: true, force: true });
  }
});
