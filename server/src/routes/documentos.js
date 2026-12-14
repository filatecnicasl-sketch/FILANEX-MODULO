import { Router } from "express";
import QRCode from "qrcode";
import path from "path";
import fs from "fs";
import Formato from "../models/Formato.js";
import { datosParaPdf } from "../services/documentoPdfData.js";
import { prepararCuentaFactura } from "../services/cuentaFactura.js";
import { formatoToHtml, claveColumna, expandirLineasEnCeldas, resolverPlantillaParaImpresion, pageDimensions } from "../services/formatoToHtml.js";
import { renderPdf } from "../services/pdfRenderer.js";
import { generarPdfFactura } from "../services/factura-pdf.js";
import { elementosSelloPagada } from "../services/selloPagada.js";
import FacturaVenta from "../models/FacturaVenta.js";
import Cliente from "../models/Cliente.js";
import Empresa from "../models/Empresa.js";

const router = Router();

const NOMBRE_FICHERO = {
  "factura-venta": "factura",
  "presupuesto-venta": "presupuesto",
  "albaran-venta": "albaran",
  "pedido-cliente": "pedido",
  "parte-taller": "parte-taller",
  "parte-sat": "parte-sat",
};

function completarTrabajosDelParte(tipo, plantilla, formData) {
  if (tipo !== "parte-taller") return;
  const elementos = plantilla.elements ?? [];
  const muestraMotivo = elementos.some(el => el.fieldKey === "trabajos.motivo" || /\{\{\s*trabajos\.motivo\s*\}\}/.test(el.text ?? ""));
  const muestraConceptos = elementos.some(el => el.type === "table" && el.columns?.some((col, indice) => claveColumna(col, indice) === "concepto"));
  if (!muestraMotivo || muestraConceptos) return;

  const motivo = formData["trabajos.motivo"] || "";
  const anotados = new Set(motivo.split(/\r?\n/).map(texto => texto.trim()));
  const trabajos = (formData.lineas ?? []).flatMap(linea => String(linea.concepto ?? "").split(/\r?\n/))
    .map(texto => texto.trim()).filter(texto => texto && !anotados.has(texto));
  formData["trabajos.motivo"] = [motivo, ...trabajos].filter(Boolean).join("\n");
}

async function plantillaPorTipo(tipo, formatoId) {
  // Formato elegido explícitamente (p. ej. el menú de imprimir ofrece varios
  // diseños de parte de trabajo): se respeta sólo si es del tipo pedido.
  if (formatoId) {
    const f = await Formato.findById(formatoId).lean();
    if (f && f.tipoDocumento === tipo) return f;
  }
  return (
    (await Formato.findOne({ tipoDocumento: tipo, porDefecto: true }).lean()) ??
    (await Formato.findOne({ tipoDocumento: tipo }).sort({ createdAt: 1 }).lean())
  );
}

// Marca de agua BORRADOR: una factura sin validar no debe parecer definitiva
// cuando se imprime (no lleva número, QR ni registro VeriFactu todavía).
function elementosBorrador(factura) {
  if (factura?.estado !== "borrador") return null;
  return [
    {
      id: "marca-borrador",
      type: "text",
      x: 10,
      y: 110,
      w: 190,
      h: 40,
      text: "BORRADOR",
      fontSize: 56,
      bold: true,
      align: "center",
      color: "#b91c1c",
      opacity: 0.15,
      rotate: -28,
    },
  ];
}

// Bloque de QR tributario VeriFactu, arriba a la derecha. Se añade al HTML
// de la plantilla para que la factura entregada al cliente lleve siempre el
// QR obligatorio, aunque el usuario haya personalizado el diseño.
async function bloqueQrVerifactu(qrContenido) {
  const dataUri = await QRCode.toDataURL(qrContenido, { errorCorrectionLevel: "M", width: 300, margin: 0 });
  return `<div style="position:absolute;right:20mm;top:8mm;width:26mm;text-align:center;">
    <img src="${dataUri}" style="width:24mm;height:24mm;" alt="QR VeriFactu" />
    <div style="font-size:6pt;color:#444;line-height:1.25;margin-top:1mm;">
      <strong>VERI*FACTU</strong><br>Verificable en sede electrónica AEAT
    </div>
  </div>`;
}

// Lee una imagen de firma (ruta relativa a /uploads/...) y la devuelve como
// data URI para poder incrustarla tanto en PDF como en impresión rápida.
function firmaComoDataUri(url) {
  if (!url) return "";
  if (url.startsWith("data:")) return url;
  const rel = url.replace(/^\/+/, "");
  const abs = path.join(process.cwd(), rel);
  try {
    const buf = fs.readFileSync(abs);
    const ext = path.extname(abs).toLowerCase();
    const mime = ext === ".png" ? "image/png" : ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : "image/png";
    return `data:${mime};base64,${buf.toString("base64")}`;
  } catch {
    return "";
  }
}

// Construye el mapa de firmas a partir de la plantilla. Cada elemento de tipo
// "signature" recibe la imagen guardada, usando su propio id como clave. Así
// funciona independientemente del id que tenga el elemento en la plantilla.
function signaturesParaPlantilla(plantilla, firma) {
  if (!firma?.imagen) return {};
  const dataUri = firmaComoDataUri(firma.imagen);
  if (!dataUri) return {};
  const sigs = {};
  const elements = Array.isArray(plantilla) ? plantilla.flatMap((p) => p.elements ?? []) : plantilla.elements ?? [];
  for (const el of elements) {
    if (el.type === "signature") {
      sigs[el.id] = dataUri;
    }
  }
  return sigs;
}

// Si el documento lleva firma pero la plantilla no tiene un elemento
// "signature", se añade uno automáticamente en la zona de conforme. Así las
// plantillas antiguas o personalizadas sin firma siguen mostrándola.
function asegurarElementoFirma(plantilla, firma) {
  if (!firma?.imagen) return plantilla;
  const elements = Array.isArray(plantilla) ? plantilla[0]?.elements ?? [] : plantilla.elements ?? [];
  if (elements.some((e) => e.type === "signature")) return plantilla;

  const nuevo = JSON.parse(JSON.stringify(plantilla));
  const target = Array.isArray(nuevo) ? nuevo[0] : nuevo;
  target.elements = target.elements ?? [];
  target.elements.push({
    id: `firma-auto-${Date.now()}`,
    type: "signature",
    x: 20,
    y: 250,
    w: 80,
    h: 25,
    label: "Firma conforme",
  });
  return nuevo;
}

// Genera PDF de un documento comercial usando la plantilla editable.
// Para facturas VeriFactu emitidas se añade el QR tributario obligatorio.
router.get("/:tipo/:id/pdf", async (req, res, next) => {
  try {
    const { tipo, id } = req.params;
    const plantilla = await plantillaPorTipo(tipo, req.query.formato);

    // Sin plantilla editable, la factura cae al PDF clásico de PDFKit.
    if (!plantilla && tipo === "factura-venta") {
      const factura = await FacturaVenta.findById(id).populate("cliente").lean();
      if (!factura) return res.status(404).json({ error: "Factura no encontrada" });
      const empresa = await Empresa.findOne().lean();
      const buffer = await generarPdfFactura({ empresa, factura, cliente: factura.cliente });
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="factura-${factura.serieNumero}.pdf"`);
      return res.send(buffer);
    }
    if (!plantilla) return res.status(404).json({ error: "No hay plantilla de impresión para este documento" });

    const { formData, logoUrl, firma, qrContenido } = await datosParaPdf(tipo, id);
    completarTrabajosDelParte(tipo, plantilla, formData);
    const plantillaFactura = tipo === "factura-venta" ? prepararCuentaFactura(plantilla, formData) : plantilla;
    const plantillaConFirma = asegurarElementoFirma(plantillaFactura, firma);
    const signatures = signaturesParaPlantilla(plantillaConFirma, firma);

    // Sello PAGADA: si la factura está totalmente cobrada, se añade la
    // imagen del sello en el hueco bajo las líneas (sin tocar la plantilla).
    if (tipo === "factura-venta") {
      const factura = await FacturaVenta.findById(id).lean();
      const sello = elementosSelloPagada(factura);
      if (sello) plantillaConFirma.elements = [...(plantillaConFirma.elements ?? []), ...sello];
      const borrador = elementosBorrador(factura);
      if (borrador) plantillaConFirma.elements = [...(plantillaConFirma.elements ?? []), ...borrador];
    }

    let { html, css, pageSize, pageOrientation } = formatoToHtml(plantillaConFirma, formData, signatures, {
      logoUrl,
    });

    if (tipo === "factura-venta" && qrContenido) {
      html = html.replace(/<\/div>$/, `${await bloqueQrVerifactu(qrContenido)}</div>`);
    }

    const pdf = await renderPdf({ html, css, pageSize, pageOrientation });
    const numero = formData["documento.numero"] || id;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${NOMBRE_FICHERO[tipo]}-${numero}.pdf"`);
    res.send(pdf);
  } catch (err) {
    next(err);
  }
});

// Devuelve la plantilla y los datos del documento para la impresión rápida
// desde el navegador (sin generar PDF): es instantánea y no consume servidor.
router.get("/:tipo/:id/formato", async (req, res, next) => {
  try {
    const { tipo, id } = req.params;
    const plantilla = await plantillaPorTipo(tipo, req.query.formato);
    if (!plantilla) return res.status(404).json({ error: "No hay plantilla de impresión para este documento" });

    const { formData, logoUrl, firma, qrContenido } = await datosParaPdf(tipo, id);
    completarTrabajosDelParte(tipo, plantilla, formData);
    const plantillaFactura = tipo === "factura-venta" ? prepararCuentaFactura(plantilla, formData) : plantilla;
    const plantillaConFirma = asegurarElementoFirma(plantillaFactura, firma);
    const datos = expandirLineasEnCeldas(plantillaConFirma, formData);
    if (tipo !== "parte-taller") delete datos.lineas;

    const qr = qrContenido
      ? await QRCode.toDataURL(qrContenido, { errorCorrectionLevel: "M", width: 300, margin: 0 })
      : null;

    const resuelta = resolverPlantillaParaImpresion(plantillaConFirma, formData, logoUrl);

    // Sello PAGADA también en la impresión rápida, cuando está cobrada.
    if (tipo === "factura-venta") {
      const factura = await FacturaVenta.findById(id).lean();
      const sello = elementosSelloPagada(factura);
      if (sello) resuelta.elements = [...resuelta.elements, ...sello];
      const borrador = elementosBorrador(factura);
      if (borrador) resuelta.elements = [...resuelta.elements, ...borrador];
    }

    if (qr) {
      // El QR tributario debe salir también en la impresión rápida,
      // arriba a la derecha (esquina superior derecha de la zona útil).
      const { w } = pageDimensions(resuelta.page);
      const xQr = w - 20 - 24;
      resuelta.elements = [
        ...resuelta.elements,
        { id: "qr-verifactu", type: "image", x: xQr, y: 8, w: 24, h: 24, src: qr },
        {
          id: "qr-verifactu-txt",
          type: "text",
          x: xQr - 2,
          y: 33,
          w: 28,
          h: 7,
          text: "VERI*FACTU\nVerificable en sede electrónica AEAT",
          fontSize: 6,
          align: "center",
          color: "#444444",
        },
      ];
    }

    res.json({
      plantilla: resuelta,
      formData: datos,
      signatures: signaturesParaPlantilla(plantillaConFirma, firma),
    });
  } catch (err) {
    next(err);
  }
});

export default router;
