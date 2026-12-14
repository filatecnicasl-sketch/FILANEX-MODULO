import { contextoActual } from "../models/tenant.js";
import { conflictoIntegridad } from "./identidadCliente.js";

export const camposArchivo = { archivado: { type: Boolean, default: false }, archivadoEn: Date, archivoMotivo: String };

export function proteccionFacturacionActiva() {
  return ["local", "demototal"].includes(contextoActual()?.slug);
}

function camposReferencia(schema, destino, prefijo = "") {
  const campos = [];
  schema.eachPath((nombre, campo) => {
    const ruta = prefijo + nombre;
    if (campo.options?.ref === destino || campo.caster?.options?.ref === destino) campos.push(ruta);
    if (campo.schema) campos.push(...camposReferencia(campo.schema, destino, ruta + "."));
  });
  return campos;
}

export async function referenciasEntidad(nombre, id) {
  const conn = contextoActual()?.conn;
  if (!conn) throw new Error("La revisión de referencias requiere contexto de empresa");
  const referencias = [];
  for (const Modelo of Object.values(conn.models)) {
    const campos = camposReferencia(Modelo.schema, nombre);
    if (!campos.length) continue;
    const cantidad = await Modelo.countDocuments({ $or: campos.map(campo => ({ [campo]: id })) });
    if (cantidad) referencias.push({ entidad: Modelo.modelName, cantidad, campos });
  }
  return referencias;
}

export async function archivarEntidad(Modelo, filtro, motivo) {
  if (String(motivo ?? "").trim().length < 5) throw conflictoIntegridad("Indica el motivo del archivo. Se conserva la ficha y todo su histórico.");
  return Modelo.findOneAndUpdate(filtro, { $set: { archivado: true, archivadoEn: new Date(), archivoMotivo: String(motivo).trim() } }, { new: true });
}

export function impedirBorradoFisico(schema) {
  schema.add(camposArchivo);
  for (const operacion of ["findOneAndDelete", "deleteOne", "deleteMany"]) {
    schema.pre(operacion, { document: false, query: true }, function () { throw conflictoIntegridad("La eliminación física está protegida. Archiva la ficha para conservar sus relaciones e histórico."); });
  }
  schema.pre("deleteOne", { document: true, query: false }, function () { throw conflictoIntegridad("La eliminación física está protegida. Archiva la ficha sin borrar su histórico."); });
}
