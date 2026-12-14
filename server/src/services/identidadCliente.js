import { createHash } from "node:crypto";
import { Types } from "mongoose";
import { normalizarNIF, validarNIF } from "./validacion.js";

export const normalizarNombreCliente = valor => String(valor ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
export const normalizarTelefonoCliente = valor => String(valor ?? "").replace(/\D/g, "").replace(/^(?:0034|34)(?=\d{9}$)/, "");
export function nifIdentificativo(valor) {
  const nif = normalizarNIF(valor);
  return /^(?:SINNIF|PENDIENTE)/.test(nif) || ["", "NO", "NODISPONIBLE", "CONSUMIDORFINAL", "MOSTRADOR"].includes(nif) ? "" : nif;
}

export function conflictoIntegridad(mensaje, candidatos = [], codigo = "CONFLICTO_INTEGRIDAD") {
  const error = new Error(mensaje);
  error.status = 409;
  error.codigo = codigo;
  error.candidatos = candidatos.map(ficha => ({ _id: ficha._id, codigo: ficha.codigo, nombre: ficha.nombre, nif: ficha.nif, telefono: ficha.telefono, archivado: Boolean(ficha.archivado) }));
  return error;
}

function huellaIdentidad(datos) {
  return createHash("sha256").update(JSON.stringify([normalizarNombreCliente(datos.nombre), nifIdentificativo(datos.nif), normalizarTelefonoCliente(datos.telefono), normalizarTelefonoCliente(datos.telefono2)])).digest("hex");
}

const modelosConIndicesComprobados = new WeakSet();

async function exigirIndicesIdentidad(Modelo) {
  if (modelosConIndicesComprobados.has(Modelo)) return;
  const indices = await Modelo.collection.indexes().catch(error => {
    if (error.code === 26) return [];
    throw error;
  });
  const protegidos = ["claveFiscal", "claveCoincidencia"].every(campo => indices.some(indice => indice.unique === true && indice.sparse === true && !indice.partialFilterExpression && !indice.collation && Object.keys(indice.key).length === 1 && indice.key[campo] === 1));
  if (!protegidos) throw conflictoIntegridad("La protección de identidad está pendiente de preparación en esta empresa. No se ha guardado el cliente. Soporte debe revisar las coincidencias y activar los índices expresamente; esta operación no los crea.", [], "IDENTIDAD_NO_PREPARADA");
  modelosConIndicesComprobados.add(Modelo);
}

async function comprobarIdentidad(Modelo, datos, anterior) {
  await Modelo.init();
  await exigirIndicesIdentidad(Modelo);
  const nombre = normalizarNombreCliente(datos.nombre);
  if (!nombre) throw conflictoIntegridad("El nombre del cliente es obligatorio.");
  const nif = nifIdentificativo(datos.nif);
  const motivo = String(datos.confirmacionIdentidad?.motivo ?? "").trim();
  const huella = huellaIdentidad(datos);
  if (anterior && huellaIdentidad(anterior) === huella) return {};
  const confirmacionAnterior = anterior?.confirmacionIdentidad;
  const confirmada = motivo.length >= 10 && (!anterior || confirmacionAnterior?.huella === huella || new Date(datos.confirmacionIdentidad?.fecha).getTime() > new Date(confirmacionAnterior?.fecha || 0).getTime());
  const fichas = await Modelo.find({ _id: { $ne: datos._id } }).select("codigo nombre nif telefono telefono2 archivado").lean();
  const fiscales = nif ? fichas.filter(ficha => nifIdentificativo(ficha.nif) === nif) : [];
  if (fiscales.length && (!anterior || nifIdentificativo(anterior.nif) !== nif)) {
    throw conflictoIntegridad(`Ese NIF ya corresponde a las fichas ${fiscales.map(ficha => ficha.codigo || ficha.nombre).join(", ")}. Selecciona la ficha correcta; no se ha creado ni fusionado ningún cliente.`, fiscales, "CONFLICTO_NIF");
  }
  const telefonos = [datos.telefono, datos.telefono2].map(normalizarTelefonoCliente).filter(Boolean);
  const palabras = nombre.split(" ").filter(palabra => palabra.length > 2);
  const candidatos = fichas.filter(ficha => {
    const otroNombre = normalizarNombreCliente(ficha.nombre);
    if (otroNombre === nombre) return true;
    const telefonoComun = [ficha.telefono, ficha.telefono2].some(telefono => telefonos.includes(normalizarTelefonoCliente(telefono)));
    const otrasPalabras = otroNombre.split(" ").filter(palabra => palabra.length > 2);
    const comunes = palabras.filter(palabra => otrasPalabras.includes(palabra)).length;
    return telefonoComun && comunes >= 2 && 2 * comunes / (palabras.length + otrasPalabras.length) >= 0.6;
  });
  const cambia = !anterior || huellaIdentidad(anterior) !== huella;
  if (candidatos.length && cambia && !confirmada) {
    throw conflictoIntegridad(`Hay posibles coincidencias: fichas ${candidatos.map(ficha => ficha.codigo || ficha.nombre).join(", ")}. Revisa NIF y teléfonos. Selecciona una ficha existente o confirma expresamente que es otra persona indicando el motivo.`, candidatos, "CONFLICTO_NOMBRE");
  }
  if (candidatos.length && cambia && confirmada) {
    const sinDistinguir = candidatos.filter(ficha => {
      const otroNif = nifIdentificativo(ficha.nif);
      if (validarNIF(nif) && validarNIF(otroNif) && nif !== otroNif) return false;
      const otrosTelefonos = [ficha.telefono, ficha.telefono2].map(normalizarTelefonoCliente).filter(Boolean);
      return !telefonos.length || !otrosTelefonos.length || telefonos.some(telefono => otrosTelefonos.includes(telefono));
    });
    if (sinDistinguir.length) {
      throw conflictoIntegridad("La justificación no basta para distinguir estas fichas. Completa y contrasta sus NIF o teléfonos antes de crear otra identidad, o selecciona la ficha existente. No se ha guardado una segunda ficha.", sinDistinguir, "IDENTIDAD_INSUFICIENTE");
    }
  }
  if (datos.mostrador && anterior?.mostrador !== true && (nombre !== "CONSUMIDOR FINAL" || nif)) throw conflictoIntegridad("El cliente de mostrador solo puede ser Consumidor final, sin identificación fiscal.");
  if (!anterior && !datos.mostrador && !validarNIF(nif)) {
    throw conflictoIntegridad("Para crear una ficha de cliente necesitas un NIF válido. Si aún no lo tienes, guarda la cita sin crear una ficha.", [], "DATOS_IDENTIFICACION_OBLIGATORIOS");
  }
  const claveExcepcion = createHash("sha256").update(JSON.stringify([nombre, validarNIF(nif) ? nif : [...new Set(telefonos)].sort()])).digest("hex");
  return { claveFiscal: nif || undefined, claveCoincidencia: confirmada ? `EXCEPCION:${claveExcepcion}` : nombre, provisional: !nif, ...(confirmada ? { confirmacionIdentidad: { ...datos.confirmacionIdentidad, motivo, huella } } : {}) };
}

export async function resolverClienteAseguradora(Modelo, aseguradora, siguienteCodigo) {
  const nif = nifIdentificativo(aseguradora.nif);
  if (!validarNIF(nif)) {
    throw conflictoIntegridad("La aseguradora no tiene una ficha vinculada ni un NIF válido. Revisa sus datos antes de facturar.");
  }
  const buscar = async () => {
    const fichas = await Modelo.find().select("codigo nombre nif archivado mostrador").lean();
    const candidatas = fichas.filter(ficha => nifIdentificativo(ficha.nif) === nif);
    if (candidatas.length > 1 || candidatas.some(ficha => ficha.archivado || ficha.mostrador)) {
      throw conflictoIntegridad("El NIF de la aseguradora no identifica una única ficha activa. Revisa sus fichas antes de facturar.", candidatas, "CONFLICTO_NIF_ASEGURADORA");
    }
    return candidatas[0];
  };
  const existente = await buscar();
  if (existente) return existente;
  const { nombre, telefono, email, calle, ciudad, cp, provincia } = aseguradora;
  const codigo = await siguienteCodigo(Modelo);
  try {
    return await Modelo.create({ codigo, nombre, nif, telefono, email, direccion: { calle, ciudad, cp, provincia } });
  } catch (error) {
    if (["CONFLICTO_NIF", "IDENTIDAD_CONCURRENTE"].includes(error.codigo)) {
      const concurrente = await buscar();
      if (concurrente) return concurrente;
    }
    throw error;
  }
}

export function protegerIdentidadCliente(schema, activa) {
  if (!activa) schema.set("autoIndex", false);
  const habilitada = modelo => !activa || activa(modelo);
  schema.add({
    claveFiscal: String,
    claveCoincidencia: String,
    provisional: Boolean,
    archivado: { type: Boolean, default: false },
    archivadoEn: Date,
    archivoMotivo: String,
    consolidadoEn: { type: Types.ObjectId, ref: "Cliente" },
    confirmacionIdentidad: { motivo: String, fecha: Date, usuario: String, huella: String },
  });
  if (!activa) {
    schema.index({ claveFiscal: 1 }, { unique: true, sparse: true });
    schema.index({ claveCoincidencia: 1 }, { unique: true, sparse: true });
  }
  schema.pre("save", async function () {
    if (!habilitada(this.constructor)) return;
    if (!this.isNew && !["nombre", "nif", "telefono", "telefono2"].some(campo => this.isModified(campo))) return;
    const anterior = this.isNew ? null : await this.constructor.findById(this._id).lean();
    Object.assign(this, await comprobarIdentidad(this.constructor, this.toObject(), anterior));
  });
  for (const operacion of ["findOneAndUpdate", "updateOne"]) schema.pre(operacion, async function () {
    if (!habilitada(this.model)) return;
    const update = this.getUpdate();
    if (Array.isArray(update)) throw conflictoIntegridad("Esta actualización de clientes requiere el circuito de integridad.");
    if (this.getOptions().upsert) throw conflictoIntegridad("Selecciona o crea expresamente la ficha del cliente; no se permiten enlaces ni altas silenciosos por nombre.");
    const campos = { ...update, ...update.$set };
    if (!["nombre", "nif", "telefono", "telefono2"].some(campo => campo in campos || campo in (update.$unset || {}))) return;
    const anterior = await this.model.findOne(this.getFilter()).lean();
    if (!anterior) return;
    const datos = { ...anterior, ...campos, _id: anterior._id };
    for (const campo of Object.keys(update.$unset || {})) delete datos[campo];
    const claves = await comprobarIdentidad(this.model, datos, anterior);
    update.$set = { ...update.$set };
    update.$unset = { ...update.$unset };
    for (const [campo, valor] of Object.entries(claves)) {
      delete update[campo];
      if (valor === undefined) { delete update.$set[campo]; update.$unset[campo] = ""; }
      else { delete update.$unset[campo]; update.$set[campo] = valor; }
    }
  });
  for (const operacion of ["updateMany", "replaceOne", "findOneAndReplace", "insertMany", "bulkWrite"]) schema.pre(operacion, async function () {
    if (habilitada(this.model ?? this)) throw conflictoIntegridad("Las escrituras masivas de clientes requieren una revisión de integridad. Utiliza el alta o la importación revisada.");
  });
  for (const operacion of ["save", "findOneAndUpdate", "updateOne"]) schema.post(operacion, function (error, resultado, next) {
    if (error.code === 11000 && (error.keyPattern?.claveFiscal || error.keyPattern?.claveCoincidencia)) {
      error.status = 409;
      error.codigo = "IDENTIDAD_CONCURRENTE";
      error.message = "Otra operación ha registrado esta identidad. Busca la ficha existente antes de reintentar; no se ha creado un duplicado.";
    }
    next(error);
  });
}
