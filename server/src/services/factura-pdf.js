import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { fechaDDMMYYYY } from "./verifactu.js";
import { textoSelloPagada, imagenSello } from "./selloPagada.js";
import { formatearIban } from "./cuentaFactura.js";

// PDF de factura de venta. Si la factura está emitida incluye el QR
// tributario VeriFactu (obligatorio en la factura impresa/entregada).
export async function generarPdfFactura({ empresa, factura, cliente }) {
  const doc = new PDFDocument({ size: "A4", margin: 50 });
  const chunks = [];
  doc.on("data", (c) => chunks.push(c));
  const terminado = new Promise((resolve) => doc.on("end", resolve));

  const esBorrador = factura.estado === "borrador";
  const destinatario = !esBorrador && factura.clienteFiscal ? factura.clienteFiscal : cliente;

  // Cabecera: emisor
  doc.fontSize(18).font("Helvetica-Bold").text(empresa.nombre ?? "");
  doc.fontSize(9).font("Helvetica").text(`NIF: ${empresa.nif ?? ""}`);
  const dir = empresa.direccion ?? {};
  if (dir.calle) doc.text(`${dir.calle} · ${dir.cp ?? ""} ${dir.ciudad ?? ""}`.trim());

  // Datos de la factura (derecha)
  doc
    .fontSize(14)
    .font("Helvetica-Bold")
    .text(esBorrador ? "FACTURA (BORRADOR)" : `FACTURA Nº ${factura.serieNumero}`, 350, 50, { width: 195, align: "right" });
  doc
    .fontSize(9)
    .font("Helvetica")
    .text(`Fecha: ${fechaDDMMYYYY(factura.fechaExpedicion)}`, 350, 72, { width: 195, align: "right" });

  // Cliente
  doc.moveDown(2);
  doc.fontSize(10).font("Helvetica-Bold").text("Facturar a:", 50, 130);
  doc.font("Helvetica").fontSize(10);
  doc.text(destinatario?.nombre ?? "");
  if (destinatario?.nif) doc.text(`NIF: ${destinatario.nif}`);

  // Tabla de líneas. Si alguna línea tiene descuento, se añade la columna
  // Dto% y el importe sale neto (cantidad × precio × (1 - dto/100)).
  const lineas = factura.lineas ?? [];
  const conDto = lineas.some((l) => (l.descuento ?? 0) > 0);
  const top = 200;
  doc.font("Helvetica-Bold").fontSize(9);
  doc.text("Descripción", 50, top);
  if (conDto) {
    doc.text("Uds.", 300, top, { width: 40, align: "right" });
    doc.text("Precio", 345, top, { width: 55, align: "right" });
    doc.text("Dto%", 403, top, { width: 35, align: "right" });
  } else {
    doc.text("Uds.", 330, top, { width: 45, align: "right" });
    doc.text("Precio", 380, top, { width: 60, align: "right" });
  }
  doc.text("IVA", 445, top, { width: 40, align: "right" });
  doc.text("Importe", 490, top, { width: 55, align: "right" });
  doc.moveTo(50, top + 14).lineTo(545, top + 14).strokeColor("#cccccc").stroke();

  let y = top + 22;
  doc.font("Helvetica").fontSize(9);
  for (const l of lineas) {
    const importe = (l.cantidad ?? 0) * (l.precioUnitario ?? 0) * (1 - (l.descuento ?? 0) / 100);
    doc.text(l.descripcion, 50, y, { width: conDto ? 245 : 275 });
    if (conDto) {
      doc.text(String(l.cantidad), 300, y, { width: 40, align: "right" });
      doc.text((l.precioUnitario ?? 0).toFixed(2), 345, y, { width: 55, align: "right" });
      doc.text((l.descuento ?? 0) > 0 ? `${l.descuento}%` : "", 403, y, { width: 35, align: "right" });
    } else {
      doc.text(String(l.cantidad), 330, y, { width: 45, align: "right" });
      doc.text((l.precioUnitario ?? 0).toFixed(2), 380, y, { width: 60, align: "right" });
    }
    doc.text(`${l.iva ?? 0}%`, 445, y, { width: 40, align: "right" });
    doc.text(importe.toFixed(2), 490, y, { width: 55, align: "right" });
    y += 16;
  }

  // Totales
  y += 10;
  doc.moveTo(350, y).lineTo(545, y).strokeColor("#cccccc").stroke();
  y += 8;
  doc.font("Helvetica").text("Base imponible", 380, y, { width: 105, align: "right" });
  doc.text(`${(factura.baseImponible ?? 0).toFixed(2)} EUR`, 460, y, { width: 85, align: "right" });
  y += 14;
  doc.text("IVA", 380, y, { width: 105, align: "right" });
  doc.text(`${(factura.cuotaIva ?? 0).toFixed(2)} EUR`, 460, y, { width: 85, align: "right" });
  y += 16;
  doc.font("Helvetica-Bold").fontSize(11).text("TOTAL", 380, y, { width: 105, align: "right" });
  doc.text(`${(factura.total ?? 0).toFixed(2)} EUR`, 460, y, { width: 85, align: "right" });

  doc.font("Helvetica").fontSize(9).text(`Forma de pago: ${factura.metodoPago ?? ""}`, 50, y - 30, { width: 280 });
  const iban = formatearIban(empresa.sepa?.iban);
  if (iban) doc.text(`C/C ${iban}`, 50, y - 16, { width: 280 });

  // QR tributario (solo facturas emitidas con registro VeriFactu)
  if (!esBorrador && factura.verifactu?.qrContenido) {
    const qrPng = await QRCode.toBuffer(factura.verifactu.qrContenido, {
      errorCorrectionLevel: "M",
      width: 200,
    });
    doc.image(qrPng, 50, 660, { width: 80 });
    doc
      .fontSize(7)
      .font("Helvetica")
      .text("QR tributario — Factura verificable en la sede electrónica de la AEAT", 140, 700, {
        width: 300,
      });
  }
  if (factura.estado === "anulada") {
    doc.fontSize(24).font("Helvetica-Bold").fillColor("red").text("ANULADA", 350, 400, { align: "right", width: 195 });
    doc.fillColor("black");
  }

  // Sello PAGADA: solo cuando la factura está totalmente cobrada. Imagen del
  // sello en el hueco en blanco bajo las líneas + fecha y medio del cobro.
  const textoSello = textoSelloPagada(factura);
  if (textoSello) {
    const ySello = Math.min(Math.max(y + 30, 395), 600);
    doc.save();
    doc.rotate(-10, { origin: [210, ySello + 35] });
    doc.opacity(0.9);
    doc.image(imagenSello().buffer, 110, ySello, { width: 200 });
    doc.fontSize(10).font("Helvetica-Bold").fillColor("#1a8f4a")
      .text(textoSello, 60, ySello + 68, { width: 300, align: "center" });
    doc.restore();
    doc.fillColor("black").opacity(1);
  }

  doc.end();
  await terminado;
  return Buffer.concat(chunks);
}
