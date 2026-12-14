import assert from "node:assert/strict";
import { chromium } from "playwright";
import { PDFParse } from "pdf-parse";
import { formatoToHtml, expandirLineasEnCeldas, resolverPlantillaParaImpresion } from "../src/services/formatoToHtml.js";
import { paginarParte } from "../src/services/paginarParte.js";
import mongoose from "mongoose";
import { renderPdf, cerrarPoolPdf } from "../src/services/pdfRenderer.js";

const browser = await chromium.launch({ headless: true });
const cabecera = { id: "cabecera", type: "text", text: "TRABAJOS A REALIZAR", x: 10, y: 10, w: 180, h: 10, fontSize: 12 };
const tabla = { id: "tabla", type: "table", x: 10, y: 100, w: 190, h: 80, rows: 10, fontSize: 9, headerFontSize: 9, columns: [{ title: "Descripción", key: "concepto", width: 0.8 }, { title: "Cantidad", key: "cantidad", width: 0.2 }], showRowNumbers: false };
const texto = Array.from({ length: 75 }, (_, indice) => `TRABAJO-${String(indice).padStart(3, "0")}: revisar y reparar todos los daños indicados por el cliente.`).join("\n");
const lineas = Array.from({ length: 42 }, (_, indice) => ({ concepto: `DETALLE-${String(indice).padStart(3, "0")} Pieza y trabajo de reparación`, cantidad: String(indice + 1) }));
const casos = [
  { nombre: "42 líneas y 75 trabajos", tipo: "textarea", text: texto, lineas },
  { nombre: "una línea que ocupa varias páginas", tipo: "text", text: texto, lineas: [{ concepto: "Descripción muy larga. ".repeat(800) + "ULTIMO-DETALLE", cantidad: "1" }] },
  { nombre: "campo de trabajos de formatos antiguos", tipo: "field", text: texto, lineas: [] },
  { nombre: "parte corto", tipo: "textarea", text: "Un trabajo sencillo", lineas: [{ concepto: "Un detalle", cantidad: "1" }] },
];
try {
  if (process.argv[2]) {
    const cliente = new mongoose.mongo.MongoClient(process.env.TEST_MONGODB_URI || "mongodb://127.0.0.1:27019", { serverSelectionTimeoutMS: 10000 });
    try {
      await cliente.connect();
      const db = cliente.db(process.argv[2]);
      const formatos = await db.collection("formatos").find({ tipoDocumento: "parte-taller" }).toArray();
      assert.ok(formatos.length, "La empresa debe tener formatos de parte de taller");
      const ordenes = await db.collection("ordentrabajos").find({}, { projection: { numero: 1, motivo: 1, lineas: 1 } }).toArray();
      const largas = [...new Map([
        ...ordenes.sort((primera, segunda) => (segunda.motivo?.length || 0) - (primera.motivo?.length || 0)).slice(0, 3),
        ...ordenes.sort((primera, segunda) => (segunda.lineas?.length || 0) - (primera.lineas?.length || 0)).slice(0, 2),
      ].map(orden => [String(orden._id), orden])).values()];
      assert.ok(largas.length, "La empresa debe tener órdenes");
      for (const template of formatos) {
        for (const orden of largas) casos.push({ nombre: `${template.nombre}: ${orden.numero}`, template: JSON.parse(JSON.stringify(template)), text: orden.motivo || "", lineas: (orden.lineas || []).map(linea => ({ concepto: [linea.descripcion, linea.detalle].filter(Boolean).join("\n"), cantidad: String(linea.cantidad || ""), tipo: linea.tipo || "" })) });
      }
      console.log(`Lectura sin escrituras: ${formatos.length} formato(s) y ${largas.length} orden(es) de la empresa para comprobar la impresión local`);
    } finally { await cliente.close(); }
  }
  for (const caso of casos) {
    const template = caso.template ?? { id: "prueba", tipoDocumento: "parte-taller", page: { size: "A4", orientation: "portrait" }, elements: [cabecera, { id: "motivo", type: caso.tipo, fieldKey: "trabajos.motivo", text: "{{trabajos.motivo}}", x: 10, y: 30, w: 190, h: 55, fontSize: 10 }, tabla] };
    const datos = { "trabajos.motivo": caso.text, lineas: caso.lineas };
    const page = await browser.newPage();
    for (const pipeline of ["servidor", "navegador"]) {
      if (pipeline === "servidor") {
        const documento = formatoToHtml(template, datos);
        await page.setContent(`<style>*{box-sizing:border-box}body{margin:0}${documento.css}</style>${documento.html}`);
      } else {
        await page.goto("http://127.0.0.1:5173/");
        await page.evaluate(async ({ template, datos }) => {
          const moduloReact = await import("/node_modules/.vite/deps/react.js");
          const React = moduloReact.default ?? moduloReact;
          const moduloDom = await import("/node_modules/.vite/deps/react-dom_client.js");
          const { createRoot } = moduloDom.default ?? moduloDom;
          const { flushSync } = await import("/node_modules/.vite/deps/react-dom.js").then(mod => mod.default ?? mod);
          const { PrintSheet } = await import("/src/editor/PrintSheet.jsx");
          document.getElementById("root").remove();
          const contenedor = document.createElement("div");
          document.body.appendChild(contenedor);
          flushSync(() => createRoot(contenedor).render(React.createElement(PrintSheet, { template, formData: datos, signatures: {} })));
          await document.fonts.ready;
        }, { template: resolverPlantillaParaImpresion(template, datos), datos: expandirLineasEnCeldas(template, datos) });
      }
      await page.evaluate(paginarParte, await page.$("body"));
      const resultado = await page.evaluate(() => {
        const paginas = Array.from(document.querySelectorAll('[data-parte-pagina="1"]'));
        return {
          paginas: paginas.length,
          texto: paginas.map(hoja => hoja.querySelector('[data-parte-flujo="1"] [data-parte-texto]')?.textContent ?? "").join(""),
          tablas: Array.from({ length: 20 }, (_, columna) => paginas.flatMap(hoja => Array.from(hoja.querySelectorAll('[data-parte-tipo="table"] tbody tr')).map(fila => fila.cells[columna]?.textContent || "")).join("")),
          desbordes: paginas.flatMap(hoja => Array.from(hoja.querySelectorAll('[data-parte-flujo="1"], [data-parte-tipo="table"]')).filter(area => {
            const contenido = area.querySelector('table, [data-parte-texto]');
            const caja = area.getBoundingClientRect();
            const interior = contenido.getBoundingClientRect();
            return interior.bottom > caja.bottom + 1 || interior.top < caja.top - 1;
          })).length,
        };
      });
      assert.equal(resultado.texto, caso.text, `${pipeline}: texto completo: ${caso.nombre}`);
      if (template.elements.some(elemento => elemento.type === "table")) {
        for (const linea of caso.lineas) assert.ok(resultado.tablas.some(columna => columna.includes(linea.concepto)), `${pipeline}: detalle completo: ${caso.nombre}`);
      }
      assert.equal(resultado.desbordes, 0, `${pipeline}: cajas sin recortes`);
      if (caso.nombre === "parte corto") assert.equal(resultado.paginas, 1);
      console.log(`OK ${pipeline}: ${caso.nombre}: ${resultado.paginas} página(s), contenido completo y sin desbordes`);
    }
    const pdf = await renderPdf(formatoToHtml(template, datos));
    const parser = new PDFParse({ data: pdf });
    try {
      const extraido = await parser.getText();
      const textoPdf = extraido.text.replace(/\s+/g, "");
      assert.ok(extraido.pages.every(hoja => hoja.text.trim().length > 0), `${caso.nombre}: PDF sin hojas vacías`);
      const ultimoRenglon = caso.text.trim().split(/\s+/).at(-1) || "";
      assert.ok(textoPdf.includes(caso.text.includes("TRABAJO-074") ? "TRABAJO-074" : ultimoRenglon));
      if (caso.text.includes("TRABAJO-074")) for (let indice = 0; indice < 75; indice += 1) assert.ok(textoPdf.includes(`TRABAJO-${String(indice).padStart(3, "0")}`));
      if (caso.lineas.length === 42) for (let indice = 0; indice < 42; indice += 1) assert.ok(textoPdf.includes(`DETALLE-${String(indice).padStart(3, "0")}`));
      if (caso.lineas[0]?.concepto.includes("ULTIMO-DETALLE")) assert.ok(extraido.text.includes("ULTIMO-DETALLE"));
      console.log(`OK PDF: ${caso.nombre}: ${extraido.total} página(s), contenido comprobado`);
    } finally { await parser.destroy(); }
    await page.close();
  }
} finally {
  await browser.close();
  await cerrarPoolPdf();
}
