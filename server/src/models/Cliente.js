import { Schema } from "mongoose";
import { modeloTenant } from "./tenant.js";
import { protegerIdentidadCliente } from "../services/identidadCliente.js";
import { impedirBorradoFisico } from "../services/referenciasEntidad.js";

const clienteSchema = new Schema(
  {
    empresa: { type: Schema.Types.ObjectId, ref: "Empresa" },
    // Código de ficha (el del programa antiguo al importar; se asigna solo al crear).
    codigo: { type: String, index: true, sparse: true },
    fechaAlta: { type: Date, default: Date.now, index: true },
    nombre: { type: String, required: true, index: true },
    nif: { type: String, required: true, index: true },
    // Grupo de empresas al que pertenece la sociedad (p. ej. "Grupo XYZ"):
    // una misma familia de empresas puede tener varias sociedades como
    // clientes, y el grupo permite verlas juntas.
    grupo: { type: String, trim: true, index: true, sparse: true },
    email: { type: String, index: true, sparse: true },
    telefono: { type: String, index: true, sparse: true },
    telefono2: { type: String, index: true, sparse: true },
    iban: String, // para domiciliación en remesas SEPA
    banco: String,
    bic: String,
    direccion: {
      calle: String,
      cp: String,
      ciudad: String,
      provincia: String,
    },
    // Entrega distinta de la fiscal (obras, naves, delegaciones…)
    direccionEntrega: {
      calle: String,
      ciudad: String,
      cp: String,
    },
    esAdministracionPublica: { type: Boolean, default: false }, // factura electrónica FACe
    // Cliente genérico del TPV ("Consumidor final"): lo crea el módulo TPV
    // automáticamente y no aparece en los listados de clientes.
    mostrador: { type: Boolean, default: false, index: true },
    comunicaciones: {
      whatsapp: {
        autorizado: { type: Boolean, default: false },
        fecha: Date,
        origen: String,
        revocadoAt: Date,
      },
    },
    notas: String,
    // Documentación adjunta del cliente: NIF/CIF, escrituras, poderes,
    // contratos… (igual que los adjuntos de suministros de energía).
    documentos: [
      {
        url: String,
        nombre: String,
        fecha: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

// Índice de texto para búsquedas por nombre, NIF o código.
clienteSchema.index({ nombre: "text", nif: "text", codigo: "text" });

protegerIdentidadCliente(clienteSchema);
impedirBorradoFisico(clienteSchema);

export default modeloTenant("Cliente", clienteSchema);
