import { Schema } from "mongoose";
import { modeloTenant } from "./tenant.js";
import { lineaSchema } from "./FacturaVenta.js";

const presupuestoSchema = new Schema(
  {
    empresa: { type: Schema.Types.ObjectId, ref: "Empresa" },
    numero: Number,
    serieNumero: String, // p.ej. "P-1"
    fecha: { type: Date, default: Date.now },
    validezDias: { type: Number, default: 30 },
    cliente: { type: Schema.Types.ObjectId, ref: "Cliente", required: true },
    // Entrega distinta de la dirección fiscal (se traslada a albarán y factura).
    direccionEntrega: {
      calle: String,
      ciudad: String,
      cp: String,
    },
    lineas: [lineaSchema],
    baseImponible: { type: Number, default: 0 },
    cuotaIva: { type: Number, default: 0 },
    total: { type: Number, default: 0 },
    estado: {
      type: String,
      enum: ["borrador", "enviado", "aceptado", "rechazado", "facturado"],
      default: "borrador",
    },
    facturaVenta: { type: Schema.Types.ObjectId, ref: "FacturaVenta" },
    trabajoCarpinteria: { type: Schema.Types.ObjectId, ref: "TrabajoCarpinteria" },
    conversion: { _id: false, fecha: Date },
    albaranVenta: { type: Schema.Types.ObjectId, ref: "AlbaranVenta" },
  },
  { timestamps: true }
);

export default modeloTenant("Presupuesto", presupuestoSchema);
