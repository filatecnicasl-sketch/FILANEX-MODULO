import { Schema } from "mongoose";
import { modeloTenant } from "./tenant.js";

export const lineaSchema = new Schema(
  {
    descripcion: { type: String, required: true },
    // Texto extendido bajo la descripción (detalle del servicio, alcance del
    // mantenimiento…). Multilínea, opcional; se imprime bajo la línea.
    detalle: String,
    cantidad: { type: Number, default: 1 },
    precioUnitario: { type: Number, default: 0 },
    // Para facturas de compra en divisa extranjera: precio original en la
    // moneda del proveedor. El precioUnitario se guarda siempre en EUR.
    precioUnitarioDivisa: { type: Number, default: 0 },
    // Descuento en porcentaje sobre cantidad × precio (habitual en facturas
    // de compra: "dto 10 %"). Viaja con la línea entre documentos.
    descuento: { type: Number, default: 0 },
    iva: { type: Number, default: 21 },
    // TPV: cantidad ya devuelta de esta línea mediante rectificativas R5
    // (devoluciones parciales). La línea queda agotada cuando
    // devuelto === cantidad.
    devuelto: { type: Number, default: 0 },
    // Taller: distingue mano de obra de materiales para aplicar los
    // descuentos negociados con la aseguradora al facturar la OT.
    tipo: { type: String, enum: ["mano_obra", "material"] },
    // Taller: imputación — nombre del grupo de trabajo al que pertenece la
    // línea (p.ej. "Chapa aleta derecha"). Permite subtotales por trabajo
    // en la orden y en el parte impreso.
    grupo: String,
    // Taller: código del concepto (catálogo de conceptos, p.ej. "1" =
    // Reparar) y sección de la factura de taller a la que pertenece la
    // línea. La sección agrupa el impreso en Piezas sustituidas / Mano de
    // obra chapa / Mano de obra pintura-material.
    codigo: String,
    seccion: { type: String, enum: ["piezas", "mo_chapa", "mo_pintura"] },
    // TPV: artículo vendido, para descontar/reponer stock al cobrar o
    // devolver el ticket.
    articulo: { type: Schema.Types.ObjectId, ref: "Articulo" },
  },
  { _id: false }
);

const facturaVentaSchema = new Schema(
  {
    empresa: { type: Schema.Types.ObjectId, ref: "Empresa" },
    serie: { type: String, default: "A" },
    numero: Number,
    serieNumero: { type: String, index: true, sparse: true }, // número completo emitido: prefijo + número (p.ej. "A-1")
    // F1 = factura completa (con destinatario) · F2 = factura simplificada
    // (ticket TPV de mostrador, sin destinatario en el registro VeriFactu).
    tipoFactura: { type: String, enum: ["F1", "F2"], default: "F1", index: true },
    // Sesión de caja del TPV en la que se cobró (solo tickets F2).
    cajaSesion: { type: Schema.Types.ObjectId, ref: "CajaSesion", index: true, sparse: true },
    fechaExpedicion: { type: Date, default: Date.now, index: true },
    cliente: { type: Schema.Types.ObjectId, ref: "Cliente", required: true, index: true },
    clienteFiscal: {
      type: new Schema({
        nombre: String,
        nif: String,
        direccion: { calle: String, cp: String, ciudad: String, provincia: String },
      }, { _id: false }),
      default: undefined,
    },
    // Entrega distinta de la dirección fiscal (viene del presupuesto/albarán).
    direccionEntrega: {
      calle: String,
      ciudad: String,
      cp: String,
    },
    descripcion: String, // operación (DescripcionOperacion en el registro VeriFactu)
    // Matrícula del vehículo al que corresponde la factura (taller). Se
    // rellena sola al facturar una orden de trabajo y también se puede
    // escribir a mano en cualquier factura.
    matricula: { type: String, uppercase: true, trim: true, index: true },
    // Copia de los datos del taller en el momento de facturar: si la orden
    // se borra después, la factura se sigue reimprimiendo con todos sus
    // datos (vehículo, nº de orden, compañía, siniestro…).
    taller: {
      vehiculo: String,
      orden: String,
      aseguradora: String,
      siniestro: String,
      km: Number,
      fechaEntrada: Date,
    },
    lineas: [lineaSchema],
    baseImponible: { type: Number, default: 0 },
    cuotaIva: { type: Number, default: 0 },
    total: { type: Number, default: 0 },
    estado: {
      type: String,
      enum: ["borrador", "emitida", "anulada", "rectificada"],
      default: "borrador",
      index: true,
    },
    // Tipo de documento de venta: "venta" es la factura normal; "autofactura"
    // es la facturación por el destinatario. Es la forma habitual de liquidar
    // las comisiones de altas de comercializadoras de energía y de compañías
    // de telefonía/móvil: se contabilizan como ventas pero se listan y numeran
    // aparte (serie interna AUTO-<año>).
    tipoDocumento: {
      type: String,
      enum: ["venta", "autofactura"],
      default: "venta",
      index: true,
    },
    emisionEnCurso: { type: Date, default: null },
    rectificacionEnCurso: { type: Date, default: null },
    // Si es una rectificativa: factura original que rectifica (importes en negativo).
    rectifica: { type: Schema.Types.ObjectId, ref: "FacturaVenta", index: true },
    vencimiento: Date,
    // Método de pago previsto: texto libre, sale del catálogo configurable
    // de la empresa (Sistema → Series → Métodos de pago). Si el método tiene
    // plazos (p.ej. [30, 60, 90]) la factura genera esos vencimientos.
    metodoPago: { type: String, default: "Transferencia" },
    // Vencimientos parciales cuando el pago es a plazos (30/60/90, etc.).
    plazos: [
      {
        fecha: Date,
        importe: Number,
        _id: false,
      },
    ],
    cobros: [
      {
        fecha: { type: Date, default: Date.now },
        importe: { type: Number, required: true },
        metodo: {
          type: String,
          enum: ["transferencia", "efectivo", "tarjeta", "remesa", "otro"],
          default: "transferencia",
        },
        notas: String,
        _id: Schema.Types.ObjectId,
      },
    ],
    operacionesCobro: [{ clave: String, huella: String, _id: false }],
    remesa: { type: Schema.Types.ObjectId, ref: "Remesa" },
    origen: {
      presupuesto: { type: Schema.Types.ObjectId, ref: "Presupuesto" },
      presupuestos: [{ type: Schema.Types.ObjectId, ref: "Presupuesto" }],
      albaranes: [{ type: Schema.Types.ObjectId, ref: "AlbaranVenta" }],
      recurrencia: { type: Schema.Types.ObjectId, ref: "Recurrencia" },
      ordenTrabajo: { type: Schema.Types.ObjectId, ref: "OrdenTrabajo", index: true },
      ordenServicio: { type: Schema.Types.ObjectId, ref: "OrdenServicio" },
    },
    verifactu: {
      huella: String,
      huellaAnterior: String,
      qrContenido: String,
      enviada: { type: Boolean, default: false },
      estadoEnvio: String,
      fechaRegistro: Date,
    },
    documentoOriginal: String,
    notaImportacion: String,
    // Autofacturas subidas por OCR: confianza de la lectura, PDF guardado y
    // datos crudos extraídos, para revisarlos antes de validar el borrador.
    ocr: {
      confianza: Number,
      ficheroUrl: String,
      datosExtraidos: { type: Schema.Types.Mixed },
    },
  },
  { timestamps: true }
);

// Índices compuestos para los listados más frecuentes.
facturaVentaSchema.index({ estado: 1, createdAt: -1 });
facturaVentaSchema.index({ cliente: 1, createdAt: -1 });
facturaVentaSchema.index({ estado: 1, vencimiento: 1 });

// Cobrado acumulado y estado de cobro derivado (no se persisten).
facturaVentaSchema.methods.cobrado = function () {
  return Math.round((this.cobros ?? []).reduce((s, c) => s + (c.importe ?? 0), 0) * 100) / 100;
};
facturaVentaSchema.methods.estadoCobro = function () {
  if (this.estado === "anulada") return "anulada";
  // Una rectificativa (total negativo) no es un cobro pendiente: si algo,
  // es una devolución a favor del cliente. Tratarla como saldada para que
  // no ensucie la tesorería con importes en negativo.
  if ((this.total ?? 0) <= 0) return "cobrada";
  const c = this.cobrado();
  if (c <= 0) return "pendiente";
  if (c + 0.005 < (this.total ?? 0)) return "parcial";
  return "cobrada";
};

export default modeloTenant("FacturaVenta", facturaVentaSchema);
