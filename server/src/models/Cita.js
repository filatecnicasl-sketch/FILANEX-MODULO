import { Schema } from "mongoose";
import { modeloTenant } from "./tenant.js";
import { protegerRelacionesTaller } from "../services/integridadTaller.js";
import { impedirBorradoFisico } from "../services/referenciasEntidad.js";
import { normalizarMatricula } from "../services/validacion.js";

export const ESTADOS_CITA = ["pendiente", "confirmada", "realizada", "cancelada"];

const citaSchema = new Schema(
  {
    // "taller": citas del módulo de taller · "general": agenda de FILANEX
    // facturación · "servicio": citas del Servicio Técnico (SAT)
    ambito: { type: String, enum: ["taller", "general", "servicio"], default: "taller", index: true },
    fecha: { type: Date, required: true }, // día de la cita (medianoche local)
    hora: { type: String, required: true }, // "09:30"
    duracion: { type: Number, default: 60 }, // minutos
    // Entrega prevista que sale en la hoja de entrada. Opcional: el taller
    // la pone solo si la sabe; si está vacía, el impreso sale sin fecha.
    entregaPrevista: Date,
    cliente: { type: Schema.Types.ObjectId, ref: "Cliente" }, // agenda general
    clienteNombre: String,
    nif: String,
    telefono: String,
    whatsappAutorizado: { type: Boolean, default: false },
    whatsappAutorizadoAt: Date,
    vehiculo: { type: Schema.Types.ObjectId, ref: "Vehiculo" },
    matricula: { type: String, uppercase: true, trim: true, set: normalizarMatricula },
    // SAT: aparato y dirección de la intervención (visitas a domicilio).
    aparato: { type: Schema.Types.ObjectId, ref: "Aparato" },
    aparatoDescripcion: String,
    direccion: String,
    motivo: String,
    // Reparaciones a realizar: salen rellenas en la tabla de la hoja de
    // entrada (DESCRIPCIÓN / MANO DE OBRA / MATERIALES). Se pueden traer
    // de la valoración enlazada y corregir en el momento de imprimir.
    lineas: {
      type: [{ descripcion: String, manoObra: String, materiales: String, _id: false }],
      default: [],
    },
    // "normal": recepción/entrega · "peritaje": el cliente deja el coche
    // para que venga el perito de la compañía a valorar los daños.
    tipo: { type: String, enum: ["normal", "peritaje"], default: "normal", index: true },
    numeroSiniestro: String, // peritaje: nº de siniestro de la compañía
    // Franquicia del seguro (€, IVA incluido) que paga el cliente. Viaja
    // cita → orden → factura a la aseguradora (se descuenta de la factura).
    franquicia: { type: Number, default: 0 },
    // Documentos adjuntos a la cita (la peritación de la compañía en PDF,
    // fotos de los daños…). Se suben desde el modal de la cita.
    adjuntos: { type: [{ url: String, nombre: String, _id: false }], default: [] },
    // Las citas del taller suelen venir de un presupuesto aceptado.
    presupuesto: { type: Boolean, default: false },
    // Si la reparación va por compañía de seguros.
    aseguradora: { type: Schema.Types.ObjectId, ref: "Aseguradora" },
    aseguradoraNombre: String, // desnormalizado para listados rápidos
    // Coche de cortesía reservado para esta cita.
    cortesia: { type: Boolean, default: false },
    cortesiaVehiculo: { type: Schema.Types.ObjectId, ref: "Vehiculo" },
    cortesiaMatricula: { type: String, uppercase: true, trim: true },
    estado: { type: String, enum: ESTADOS_CITA, default: "pendiente" },
    notas: String,
  },
  { timestamps: true }
);

citaSchema.index({ fecha: 1, hora: 1 });

protegerRelacionesTaller(citaSchema, "cita");
impedirBorradoFisico(citaSchema);

export default modeloTenant("Cita", citaSchema);
