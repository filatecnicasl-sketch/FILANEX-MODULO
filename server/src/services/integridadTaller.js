import { Types } from "mongoose";
import { contextoActual } from "../models/tenant.js";
import { normalizarMatricula } from "./validacion.js";
import { conflictoIntegridad, normalizarNombreCliente } from "./identidadCliente.js";

function entradaInvalida(mensaje) {
  const error = conflictoIntegridad(mensaje);
  error.status = 400;
  return error;
}

function idValido(valor, nombre) {
  if (!Types.ObjectId.isValid(String(valor))) throw entradaInvalida(`El identificador de ${nombre} no es válido.`);
  return new Types.ObjectId(String(valor));
}

export async function validarRelacionTaller(datos, { anterior, tipo = "actuacion" } = {}) {
  const conn = contextoActual()?.conn;
  if (!conn) throw new Error("La comprobación de relaciones requiere contexto de empresa");
  const campos = tipo === "vehiculo" ? ["cliente", "matricula"] : ["cliente", "vehiculo", "matricula"];
  if (anterior && campos.every(campo => String(datos[campo] ?? "") === String(anterior[campo] ?? ""))) return {};
  let cliente;
  if (datos.cliente) {
    cliente = await conn.collection("clientes").findOne({ _id: idValido(datos.cliente, "cliente") });
    if (!cliente) throw entradaInvalida("El cliente no existe en esta empresa. Selecciona una ficha activa.");
    if (cliente.archivado) throw conflictoIntegridad("El cliente está archivado. Selecciona una ficha activa.");
  }
  if (tipo === "vehiculo") return cliente ? { clienteNombre: cliente.nombre } : {};
  const matricula = normalizarMatricula(datos.matricula);
  const vehiculo = datos.vehiculo
    ? await conn.collection("vehiculos").findOne({ _id: idValido(datos.vehiculo, "vehículo") })
    : matricula ? await conn.collection("vehiculos").findOne({ matricula }) : null;
  if (datos.vehiculo && !vehiculo) throw entradaInvalida("El vehículo seleccionado no existe en esta empresa.");
  if (vehiculo?.archivado) throw conflictoIntegridad("El vehículo está archivado. No puede utilizarse para una actuación nueva.");
  if (vehiculo && matricula && normalizarMatricula(vehiculo.matricula) !== matricula) throw conflictoIntegridad("La matrícula no corresponde al vehículo seleccionado. Revisa ambos datos antes de guardar.");
  if (vehiculo?.cliente && cliente && String(vehiculo.cliente) !== String(cliente._id)) {
    const titular = await conn.collection("clientes").findOne({ _id: vehiculo.cliente });
    throw conflictoIntegridad(`El vehículo ${vehiculo.matricula} corresponde a la ficha ${titular?.codigo || "sin titular válido"} (${titular?.nombre || vehiculo.clienteNombre || "revisar"}), pero has seleccionado la ficha ${cliente.codigo || cliente.nombre}. No se ha cambiado el titular. Revisa la identidad o utiliza Cambio de titular con su motivo.`, [titular, cliente].filter(Boolean));
  }
  if (vehiculo?.cliente && !cliente && tipo !== "cita") {
    cliente = await conn.collection("clientes").findOne({ _id: vehiculo.cliente, archivado: { $ne: true } });
    if (!cliente) throw conflictoIntegridad("El vehículo tiene una referencia de cliente inexistente o archivada. Revisa su ficha antes de continuar.");
    if (datos.clienteNombre && normalizarNombreCliente(datos.clienteNombre) !== normalizarNombreCliente(cliente.nombre)) throw conflictoIntegridad(`El nombre escrito no coincide con el titular del vehículo, ficha ${cliente.codigo || cliente.nombre}. Selecciona expresamente la ficha correcta.`);
  }
  return { ...(vehiculo ? { vehiculo: vehiculo._id, matricula: vehiculo.matricula } : {}), ...(cliente ? { cliente: cliente._id, clienteNombre: cliente.nombre } : {}) };
}

export function protegerRelacionesTaller(schema, tipo) {
  schema.pre("save", async function () {
    if (!this.isNew && !["cliente", "vehiculo", "matricula"].some(campo => this.isModified(campo))) return;
    const anterior = this.isNew ? null : await this.constructor.findById(this._id).lean();
    if (tipo === "vehiculo" && anterior && String(anterior.cliente ?? "") !== String(this.cliente ?? "")) throw conflictoIntegridad("Utiliza Cambio de titular para registrar el motivo sin modificar documentos históricos.");
    Object.assign(this, await validarRelacionTaller(this.toObject(), { anterior, tipo }));
  });
  for (const operacion of ["replaceOne", "findOneAndReplace", "insertMany", "bulkWrite"]) schema.pre(operacion, async function () { throw conflictoIntegridad("Las escrituras masivas de taller requieren el circuito de integridad."); });
  schema.pre("updateMany", async function () {
    const update = this.getUpdate();
    if (Array.isArray(update) || Object.keys({ ...update, ...update?.$set, ...update?.$unset, ...update?.$rename }).some(campo => ["cliente", "vehiculo", "matricula"].some(protegido => campo === protegido || campo.startsWith(protegido + ".")))) throw conflictoIntegridad("Los vínculos se revisan ficha a ficha; no se modifican mediante una escritura masiva.");
  });
  for (const operacion of ["findOneAndUpdate", "updateOne"]) schema.pre(operacion, async function () {
    const update = this.getUpdate();
    if (Array.isArray(update)) throw conflictoIntegridad("Esta actualización requiere el circuito de integridad del taller.");
    const campos = { ...update, ...update.$set, ...update.$setOnInsert };
    if (!["cliente", "vehiculo", "matricula"].some(campo => campo in campos || campo in (update.$unset || {}))) return;
    const anterior = await this.model.findOne(this.getFilter()).lean();
    if (!anterior && !this.getOptions().upsert) return;
    const datos = { ...anterior, ...campos };
    for (const campo of Object.keys(update.$unset || {})) delete datos[campo];
    const relacion = await validarRelacionTaller(datos, { anterior, tipo });
    if (tipo === "vehiculo" && anterior && String(anterior.cliente ?? "") !== String(datos.cliente ?? "") && !this.getOptions().cambioTitularExplicito) throw conflictoIntegridad("El titular no se cambia al guardar una cita, recepción o ficha. Utiliza Cambio de titular y registra el motivo.");
    this.setUpdate({ ...update, $set: { ...update.$set, ...relacion } });
  });
}
