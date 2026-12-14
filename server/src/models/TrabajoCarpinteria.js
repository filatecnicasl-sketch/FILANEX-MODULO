import { Schema } from "mongoose";
import { modeloTenant } from "./tenant.js";
import { impedirBorradoFisico } from "../services/referenciasEntidad.js";

const importe = { type: Number, min: 0, default: null };

const medidaSchema = new Schema({
  nombre: { type: String, required: true, trim: true, maxlength: 200 },
  ancho: { type: Number, min: 0, default: null },
  alto: { type: Number, min: 0, default: null },
  fondo: { type: Number, min: 0, default: null },
  unidad: { type: String, enum: ["mm", "cm", "m"], default: "mm" },
  cantidad: { type: Number, min: 0, default: 1 },
  notas: { type: String, trim: true, maxlength: 5000 },
});

const materialSchema = new Schema({
  descripcion: { type: String, required: true, trim: true, maxlength: 300 },
  articulo: { type: Schema.Types.ObjectId, ref: "Articulo" },
  cantidadPrevista: { type: Number, min: 0, default: null },
  cantidadReal: { type: Number, min: 0, default: null },
  unidad: { type: String, trim: true, maxlength: 30 },
  costeUnitarioPrevisto: importe,
  costeUnitarioReal: importe,
  pendientePedido: { type: Boolean, default: false },
  notas: { type: String, trim: true, maxlength: 5000 },
});

const costeSchema = new Schema({
  descripcion: { type: String, required: true, trim: true, maxlength: 300 },
  tipo: { type: String, enum: ["mano_obra", "otros"], required: true },
  cantidadPrevista: { type: Number, min: 0, default: null },
  cantidadReal: { type: Number, min: 0, default: null },
  costeUnitarioPrevisto: importe,
  costeUnitarioReal: importe,
  notas: { type: String, trim: true, maxlength: 5000 },
});

const documentoSchema = new Schema({
  clave: { type: String, required: true },
  nombre: { type: String, required: true, maxlength: 255 },
  tipo: { type: String, required: true },
  fecha: { type: Date, default: Date.now },
});

const trabajoCarpinteriaSchema = new Schema({
  cliente: { type: Schema.Types.ObjectId, ref: "Cliente", required: true, index: true },
  titulo: { type: String, required: true, trim: true, maxlength: 200 },
  descripcion: { type: String, trim: true, maxlength: 20000 },
  direccionMontaje: { type: String, trim: true, maxlength: 1000 },
  fechaPrevista: Date,
  fechaMontaje: Date,
  estado: {
    type: String,
    enum: ["pendiente_presupuesto", "aceptado", "fabricacion", "pendiente_montaje", "terminado"],
    default: "pendiente_presupuesto",
    index: true,
  },
  presupuesto: { type: Schema.Types.ObjectId, ref: "Presupuesto" },
  reservaPresupuesto: { id: Schema.Types.ObjectId, fecha: Date },
  aceptadoEn: Date,
  pedidosCompra: [{ type: Schema.Types.ObjectId, ref: "PedidoCompra" }],
  albaranesCompra: [{ type: Schema.Types.ObjectId, ref: "AlbaranCompra" }],
  facturasCompra: [{ type: Schema.Types.ObjectId, ref: "FacturaCompra" }],
  comprasContabilizadas: [{ _id: false, tipo: { type: String, enum: ["pedido", "albaran", "factura"] }, id: Schema.Types.ObjectId }],
  medidas: { type: [medidaSchema], default: [] },
  materiales: { type: [materialSchema], default: [] },
  costes: { type: [costeSchema], default: [] },
  costesRealesCompletos: { type: Boolean, default: false },
  documentos: { type: [documentoSchema], default: [] },
  notasFabricacion: { type: String, trim: true, maxlength: 20000 },
  notasMontaje: { type: String, trim: true, maxlength: 20000 },
}, { timestamps: true, optimisticConcurrency: true });

impedirBorradoFisico(trabajoCarpinteriaSchema, () => true);
trabajoCarpinteriaSchema.path("archivado", { type: Boolean, default: false, index: true });

trabajoCarpinteriaSchema.index(
  { presupuesto: 1 },
  { unique: true, partialFilterExpression: { presupuesto: { $type: "objectId" } } }
);

export default modeloTenant("TrabajoCarpinteria", trabajoCarpinteriaSchema);
