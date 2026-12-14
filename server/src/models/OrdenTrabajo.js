import { Schema } from "mongoose";
import { modeloTenant } from "./tenant.js";
import { protegerRelacionesTaller } from "../services/integridadTaller.js";
import { impedirBorradoFisico } from "../services/referenciasEntidad.js";
import { lineaSchema } from "./FacturaVenta.js";

export const ESTADOS_OT = ["recepcion", "en_curso", "finalizado", "entregado"];

export const MEDIOS_PAGO_FRANQUICIA = ["efectivo", "tarjeta", "transferencia", "bizum", "otro"];

const registroRecepcionSchema = new Schema({
  nombre: String,
  documento: String,
  domicilio: String,
  telefono: String,
  revision: String,
  cambios: [{ _id: false, fecha: Date, usuario: String, cuenta: String, campos: [String] }],
}, { _id: false });

const ordenTrabajoSchema = new Schema(
  {
    registroRecepcion: { type: registroRecepcionSchema, select: false },
    numero: { type: String, required: true, unique: true }, // OT-000001
    vehiculo: { type: Schema.Types.ObjectId, ref: "Vehiculo", index: true },
    matricula: { type: String, required: true, uppercase: true, trim: true, index: true },
    cliente: { type: Schema.Types.ObjectId, ref: "Cliente", index: true },
    clienteNombre: String,
    telefono: String,
    citaRecepcion: {
      cita: { type: Schema.Types.ObjectId, ref: "Cita" },
      nombre: String,
      fecha: Date,
      hora: String,
    },
    personaRecepcion: { type: String, trim: true, maxlength: 160 },
    personaRecogida: { type: String, trim: true, maxlength: 160 },
    trabajos: { type: [String], default: [] }, // Chapa, Pintura, Mecánica...
    motivo: String, // descripción del trabajo
    notasInternas: String, // no salen en impresos
    km: Number,
    // Recepción digital: fotos del estado del vehículo y firma del cliente
    // en tableta/móvil. Sustituye al resguardo firmado en papel.
    recepcionDigital: {
      fotos: { type: [String], default: [] }, // rutas /uploads/taller/...
      firma: {
        nombre: String,
        dni: String,
        imagen: String, // ruta /uploads/firmas/...
        fecha: Date,
      },
    },
    estado: { type: String, enum: ESTADOS_OT, default: "recepcion", index: true },
    // Se actualiza solo al mover la orden de estado para ordenar el tablón.
    estadoActualizadoEn: { type: Date, default: Date.now, index: true },
    fechaEntrada: { type: Date, default: Date.now, index: true },
    fechaEntregaPrevista: Date,
    // Entrega del vehículo terminado: se rellena al pasar la orden a
    // finalizado (momento, fotos del trabajo hecho y aviso al cliente).
    entrega: {
      fecha: Date, // día y hora de la FINALIZACIÓN del trabajo
      fechaEntrega: Date, // día y hora real de la ENTREGA al cliente
      clienteAvisado: { type: Boolean, default: false },
      avisoFecha: Date, // cuándo se le avisó
      avisoMedio: { type: String, enum: ["telefono", "whatsapp", "sms", "email", "en_persona", undefined] },
      fotos: { type: [String], default: [] }, // rutas /uploads/...
      // Tareas pendientes aunque el vehículo se entregue (recambios que no
      // llegaron, llamar al cliente cuando llegue la pieza...). Queda a la
      // vista en la orden y en el historial del vehículo (propuesta 15/10).
      notas: { type: String, default: "", maxlength: 2000 },
    },
    // PDF original de la valoración o peritación de la aseguradora.
    valoracionPdf: {
      ruta: String,
      nombre: String,
      tipo: String,
      tamano: Number,
      fecha: Date,
    },
    // Presupuesto de venta del que nace la orden: sus líneas se cargan en
    // la OT al vincularlo y queda marcado aceptado/facturado con ella.
    presupuesto: { type: Schema.Types.ObjectId, ref: "Presupuesto", index: true },
    presupuestoNumero: String, // desnormalizado (p.ej. "P-3") para listados
    presupuestos: [{ type: Schema.Types.ObjectId, ref: "Presupuesto" }],
    presupuestosNumeros: { type: [String], default: [] },
    lineas: { type: [lineaSchema], default: [] }, // mano de obra y materiales a facturar
    total: { type: Number, default: 0 }, // total con IVA de las líneas
    // Trabajo de compañía de seguros: la aseguradora lleva las condiciones
    // negociadas (precio hora MO, descuentos) que se aplican al facturar.
    aseguradora: { type: Schema.Types.ObjectId, ref: "Aseguradora", index: true },
    numeroSiniestro: String,
    // Franquicia del seguro (€, IVA incluido) a cargo del cliente. Al
    // facturar a la aseguradora se descuenta con una línea negativa.
    franquicia: { type: Number, default: 0 },
    medioPagoFranquicia: { type: String, enum: MEDIOS_PAGO_FRANQUICIA },
    facturarA: { type: String, enum: ["cliente", "aseguradora"], default: "cliente" },
    factura: { type: Schema.Types.ObjectId, ref: "FacturaVenta", index: true },
    numeroFactura: String, // se rellena al emitir la factura
    // Materiales cargados desde albaranes de compra (trazabilidad cruzada
    // con AlbaranCompra.ordenesTaller).
    albaranesCompra: [
      {
        albaran: { type: Schema.Types.ObjectId, ref: "AlbaranCompra" },
        numero: String,
        fecha: { type: Date, default: Date.now },
      },
    ],
    // Horas invertidas por operario en esta orden. Alimentan el informe
    // "horas facturadas vs invertidas" (Taller → Operarios).
    tiempos: {
      type: [
        {
          operario: { type: Schema.Types.ObjectId, ref: "Operario" },
          operarioNombre: String, // copia por si se borra el operario
          fecha: { type: Date, default: Date.now },
          horas: { type: Number, default: 0 },
          nota: String,
        },
      ],
      default: [],
    },
  },
  { timestamps: true }
);

// Índices compuestos para los listados más frecuentes.
ordenTrabajoSchema.index({ estado: 1, createdAt: -1 });
ordenTrabajoSchema.index({ cliente: 1, createdAt: -1 });
ordenTrabajoSchema.index({ matricula: 1, createdAt: -1 });

protegerRelacionesTaller(ordenTrabajoSchema, "orden");
impedirBorradoFisico(ordenTrabajoSchema);

export default modeloTenant("OrdenTrabajo", ordenTrabajoSchema);
