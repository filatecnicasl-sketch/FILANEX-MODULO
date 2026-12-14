import { Schema } from "mongoose";
import { modeloTenant } from "./tenant.js";
import { lineaSchema } from "./FacturaVenta.js";

const albaranVentaSchema = new Schema(
  {
    empresa: { type: Schema.Types.ObjectId, ref: "Empresa" },
    numero: Number,
    serieNumero: String, // p.ej. "ALB-1"
    fecha: { type: Date, default: Date.now },
    cliente: { type: Schema.Types.ObjectId, ref: "Cliente", required: true },
    // Entrega distinta de la dirección fiscal (obras, naves, delegaciones…).
    direccionEntrega: {
      calle: String,
      ciudad: String,
      cp: String,
    },
    lineas: [lineaSchema],
    estado: {
      type: String,
      enum: ["pendiente", "facturado"],
      default: "pendiente",
    },
    facturaVenta: { type: Schema.Types.ObjectId, ref: "FacturaVenta" },
    conversion: { _id: false, fecha: Date },
    origen: {
      ordenTrabajo: { type: Schema.Types.ObjectId, ref: "OrdenTrabajo" },
      presupuesto: { type: Schema.Types.ObjectId, ref: "Presupuesto" },
      presupuestos: [{ type: Schema.Types.ObjectId, ref: "Presupuesto" }],
    },
    // Firma de entrega del material (tableta/móvil): acredita quién recoge.
    firmaEntrega: {
      nombre: String,
      dni: String,
      imagen: String, // ruta /uploads/firmas/...
      fecha: Date,
    },
  },
  { timestamps: true }
);

export default modeloTenant("AlbaranVenta", albaranVentaSchema);
