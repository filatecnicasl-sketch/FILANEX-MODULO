import { validarRelacionTaller } from "../services/integridadTaller.js";
import { archivarEntidad, referenciasEntidad } from "../services/referenciasEntidad.js";
import { randomUUID } from "node:crypto";
import { Router } from "express";
import mongoose from "mongoose";
import multer from "multer";
import Vehiculo from "../models/Vehiculo.js";
import OrdenTrabajo, { ESTADOS_OT, MEDIOS_PAGO_FRANQUICIA } from "../models/OrdenTrabajo.js";
import Cita, { ESTADOS_CITA } from "../models/Cita.js";
import PrestamoCortesia from "../models/PrestamoCortesia.js";
import Valoracion, { ESTADOS_VALORACION } from "../models/Valoracion.js";
import Operario from "../models/Operario.js";
import Aseguradora from "../models/Aseguradora.js";
import ConceptoTaller from "../models/ConceptoTaller.js";
import Cliente from "../models/Cliente.js";
import Empresa from "../models/Empresa.js";
import FacturaVenta from "../models/FacturaVenta.js";
import { permiteArea } from "../config/permisos.js";
import AlbaranVenta from "../models/AlbaranVenta.js";
import Presupuesto from "../models/Presupuesto.js";
import { calcularTotales } from "../services/totales.js";
import { tomarNumeroOrdenTrabajoAtomico } from "../services/numeracion.js";
import { siguienteCodigoFicha } from "../services/codigoFicha.js";
import { requiereModulo } from "../config/modulos.js";
import { validarNIF, normalizarNIF, normalizarMatricula } from "../services/validacion.js";
import { extraerValoracion } from "../services/ocr-gemini.js";
import {
  presupuestosAbiertosCliente,
  validarPresupuestoVinculable,
  marcarPresupuestoAceptado,
} from "../services/presupuestoVinculable.js";
import aseguradoras from "./aseguradoras.js";
import { contextoTrasSubida } from "../middleware/empresa.js";
import { uploadMemoria, borrarSubida } from "../middleware/upload.js";
import { borrarArchivo, guardarArchivo, leerArchivo, urlPublica } from "../services/storage.js";
import { slugActual } from "../models/tenant.js";
import { sincronizarWhatsAppCita } from "../services/whatsapp.js";
import { escaparRegex } from "../utils/regex.js";

const router = Router();

const nombreContactoVehiculoValido = (valor) => valor === null || (typeof valor === "string" && valor.trim().length <= 160);

async function valoracionUnivocaParaOrden(matricula, numeroSiniestro, aseguradora) {
  const siniestro = typeof numeroSiniestro === "string" ? numeroSiniestro.trim() : "";
  if (!siniestro) return null;
  const candidatas = await Valoracion.find({
    matricula,
    numeroSiniestro: siniestro,
    orden: null,
    archivado: { $ne: true },
    ...(aseguradora ? { aseguradora } : {}),
  }).limit(2);
  return candidatas.length === 1 ? candidatas[0] : null;
}

router.use(async (req, res, next) => {
  try {
    if (!['POST', 'PUT'].includes(req.method)) return next();
    const edicion = req.path.match(/^\/(citas|ordenes)\/([a-f0-9]{24})$/i);
    if (!edicion && !['/recepcion', '/citas', '/ordenes'].includes(req.path)) return next();
    const Modelo = edicion?.[1] === 'citas' ? Cita : OrdenTrabajo;
    const anterior = edicion ? await Modelo.findById(edicion[2]).lean() : null;
    if (edicion && !anterior) return res.status(404).json({ error: 'Documento no encontrado' });
    const datos = { ...anterior, ...req.body, ...(req.body.clienteId ? { cliente: req.body.clienteId } : {}) };
    if (anterior && req.body.matricula !== undefined && normalizarMatricula(req.body.matricula) !== normalizarMatricula(anterior.matricula) && req.body.vehiculo === undefined) datos.vehiculo = null;
    if (anterior && req.body.vehiculo !== undefined && String(req.body.vehiculo) !== String(anterior.vehiculo) && req.body.matricula === undefined) delete datos.matricula;
    const esCita = req.path === '/citas' || edicion?.[1] === 'citas';
    if (esCita && req.body.nif !== undefined) {
      const nif = normalizarNIF(req.body.nif);
      if (nif && !validarNIF(nif)) return res.status(400).json({ error: 'El CIF/NIF de la cita no es válido. Puedes dejarlo en blanco.' });
      req.body.nif = nif || null;
    }
    if (req.path === '/recepcion' && req.body.citaId) {
      const citaOrigen = await Cita.findOne({ _id: req.body.citaId, ambito: "taller" }).select("cliente matricula").lean();
      if (!citaOrigen) return res.status(404).json({ error: "Cita no encontrada" });
      if (citaOrigen.matricula && normalizarMatricula(citaOrigen.matricula) !== normalizarMatricula(datos.matricula)) return res.status(409).json({ error: "La matrícula no coincide con la de la cita." });
      if (datos.cliente && String(citaOrigen.cliente ?? "") !== String(datos.cliente)) return res.status(409).json({ error: "La ficha no está confirmada en la cita. Corrige primero la cita." });
      datos.cliente ??= citaOrigen.cliente;
      if (!datos.cliente && await Vehiculo.exists({ matricula: normalizarMatricula(datos.matricula), cliente: { $ne: null } })) return res.status(409).json({ error: "Confirma primero en la cita qué ficha corresponde al vehículo." });
    }
    const relacion = await validarRelacionTaller(datos, { anterior, tipo: esCita ? "cita" : "actuacion" });
    Object.assign(req.body, relacion);
    if (req.path === '/recepcion' && relacion.cliente) req.body.clienteId = String(relacion.cliente);
    next();
  } catch (error) {
    if ([400, 409].includes(error.status)) return res.status(error.status).json({ error: error.message, codigo: error.codigo, candidatos: error.candidatos });
    next(error);
  }
});

const subidaFotos = uploadMemoria;
const subidaPdf = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
});

router.use(requiereModulo("taller"));
router.use("/aseguradoras", aseguradoras);

// ---------- Conceptos de taller (catálogo con código) ----------
// Operaciones habituales ("1" = Reparar…): al teclear el código en las
// líneas de la orden/factura se rellena la descripción y la sección.
const CONCEPTOS_SEMILLA = [
  { codigo: "1", descripcion: "Reparar", seccion: "mo_chapa" },
  { codigo: "2", descripcion: "Resanar", seccion: "mo_chapa" },
  { codigo: "3", descripcion: "Pintar", seccion: "mo_pintura" },
  { codigo: "4", descripcion: "Ajustar", seccion: "mo_chapa" },
  { codigo: "5", descripcion: "Sustituir", seccion: "mo_chapa" },
  { codigo: "6", descripcion: "Desmontar y montar", seccion: "mo_chapa" },
  { codigo: "7", descripcion: "Pulir", seccion: "mo_pintura" },
  { codigo: "8", descripcion: "Material de pintura", seccion: "mo_pintura" },
  { codigo: "9", descripcion: "Pieza / repuesto", seccion: "piezas" },
];

router.get("/conceptos", async (req, res, next) => {
  try {
    // Primera vez: se precarga el catálogo típico de chapa y pintura.
    if ((await ConceptoTaller.countDocuments()) === 0) {
      await ConceptoTaller.insertMany(CONCEPTOS_SEMILLA.map((c, i) => ({ ...c, orden: i })));
    }
    const lista = await ConceptoTaller.find().sort({ orden: 1, codigo: 1 }).lean();
    res.json(lista);
  } catch (err) {
    next(err);
  }
});

router.post("/conceptos", async (req, res, next) => {
  try {
    const { codigo, descripcion, seccion } = req.body;
    if (!codigo?.trim() || !descripcion?.trim()) {
      return res.status(400).json({ error: "Código y descripción son obligatorios" });
    }
    const orden = (await ConceptoTaller.countDocuments()) + 1;
    const creado = await ConceptoTaller.create({
      codigo: codigo.trim(),
      descripcion: descripcion.trim(),
      seccion,
      orden,
    });
    res.status(201).json(creado);
  } catch (err) {
    if (err?.code === 11000) return res.status(409).json({ error: "Ya existe un concepto con ese código" });
    next(err);
  }
});

router.put("/conceptos/:id", async (req, res, next) => {
  try {
    const { codigo, descripcion, seccion, orden } = req.body;
    const doc = await ConceptoTaller.findByIdAndUpdate(
      req.params.id,
      {
        ...(codigo !== undefined && { codigo: String(codigo).trim() }),
        ...(descripcion !== undefined && { descripcion: String(descripcion).trim() }),
        ...(seccion !== undefined && { seccion }),
        ...(orden !== undefined && { orden: Number(orden) || 0 }),
      },
      { new: true, runValidators: true }
    );
    if (!doc) return res.status(404).json({ error: "Concepto no encontrado" });
    res.json(doc);
  } catch (err) {
    if (err?.code === 11000) return res.status(409).json({ error: "Ya existe un concepto con ese código" });
    next(err);
  }
});

router.delete("/conceptos/:id", async (req, res, next) => {
  try {
    const doc = await ConceptoTaller.findByIdAndDelete(req.params.id);
    if (!doc) return res.status(404).json({ error: "Concepto no encontrado" });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ---------- Vehículos ----------
router.get("/vehiculos", async (req, res, next) => {
  try {
    const filtro = req.query.archivados === "1" || req.query.cliente ? {} : { archivado: { $ne: true } };
    if (req.query.cliente) filtro.cliente = req.query.cliente;
    const lista = await Vehiculo.find(filtro).sort({ matricula: 1 }).limit(500);
    res.json(lista);
  } catch (err) {
    next(err);
  }
});

// Historial del vehículo: recepciones (OT) con sus fotos del estado, de la
// más reciente a la más antigua.
router.get("/vehiculos/:id/historial", async (req, res, next) => {
  try {
    const vehiculo = await Vehiculo.findById(req.params.id).lean();
    if (!vehiculo) return res.status(404).json({ error: "Vehículo no encontrado" });
    const historial = [...(vehiculo.historial ?? [])].sort(
      (a, b) => new Date(b.fecha ?? 0) - new Date(a.fecha ?? 0)
    );
    res.json(historial);
  } catch (err) {
    next(err);
  }
});

// Documentos completos del vehículo: órdenes, presupuestos, albaranes,
// facturas, citas, valoraciones y cortesías vinculados a esta matrícula.
router.get("/vehiculos/:id/documentos", async (req, res, next) => {
  try {
    const vehiculo = await Vehiculo.findById(req.params.id).lean();
    if (!vehiculo) return res.status(404).json({ error: "Vehículo no encontrado" });

    const matricula = vehiculo.matricula;
    const matriculaEscapada = escaparRegex(matricula);
    const clienteId = vehiculo.cliente;

    // Órdenes de trabajo de esta matrícula (con la compañía para el historial)
    const ordenes = await OrdenTrabajo.find({ matricula })
      .populate("aseguradora", "nombre")
      .sort({ createdAt: -1 })
      .lean();
    const ordenIds = ordenes.map((o) => o._id);

    const idsPresupuestosOrden = ordenes.flatMap((o) => [
      o.presupuesto,
      ...(o.presupuestos ?? []),
    ]).filter(Boolean);

    // Albaranes vinculados a esas órdenes
    const albaranes = permiteArea(req.usuario, "ventas") ? await AlbaranVenta.find({
      $or: [
        { ordenTrabajo: { $in: ordenIds } },
        { "origen.ordenTrabajo": { $in: ordenIds } },
        { "origen.presupuesto": { $in: idsPresupuestosOrden } },
        { "origen.presupuestos": { $in: idsPresupuestosOrden } },
        { cliente: clienteId, "lineas.descripcion": { $regex: matriculaEscapada, $options: "i" } },
      ],
    })
      .populate("cliente", "nombre")
      .sort({ createdAt: -1 })
      .lean() : [];

    // Facturas vinculadas a esas órdenes
    const facturas = permiteArea(req.usuario, "ventas") ? await FacturaVenta.find({
      $or: [
        { "origen.ordenTrabajo": { $in: ordenIds } },
        { "origen.presupuesto": { $in: idsPresupuestosOrden } },
        { "origen.presupuestos": { $in: idsPresupuestosOrden } },
        { "origen.albaranes": { $in: albaranes.map((a) => a._id) } },
        { cliente: clienteId, "lineas.descripcion": { $regex: matriculaEscapada, $options: "i" } },
      ],
    })
      .populate("cliente", "nombre")
      .sort({ createdAt: -1 })
      .lean() : [];

    const idsPresupuestos = [
      ...idsPresupuestosOrden,
      ...albaranes.flatMap((a) => [
        a.origen?.presupuesto,
        ...(a.origen?.presupuestos ?? []),
      ]),
      ...facturas.flatMap((f) => [
        f.origen?.presupuesto,
        ...(f.origen?.presupuestos ?? []),
      ]),
    ].filter(Boolean);
    const presupuestos = permiteArea(req.usuario, "ventas") ? await Presupuesto.find({
      $or: [
        { _id: { $in: idsPresupuestos } },
        { cliente: clienteId, "lineas.descripcion": { $regex: matriculaEscapada, $options: "i" } },
      ],
    })
      .populate("cliente", "nombre")
      .sort({ createdAt: -1 })
      .lean() : [];

    // Citas de esta matrícula
    const citas = await Cita.find({ matricula })
      .sort({ fecha: -1, hora: -1 })
      .lean();

    // Valoraciones de esta matrícula
    const valoraciones = await Valoracion.find({ matricula })
      .populate("aseguradora", "nombre")
      .sort({ createdAt: -1 })
      .lean();

    // Préstamos de cortesía relacionados con esta matrícula: los de este
    // coche como vehículo de cortesía (matricula) y los que se prestaron
    // mientras este coche estaba en reparación (vehiculoReparacionMatricula).
    // Se pobla el vehículo para ver qué cortesía se prestó en cada caso.
    const cortesias = await PrestamoCortesia.find({
      $or: [{ matricula }, { vehiculoReparacionMatricula: matricula }],
    })
      .populate("vehiculo", "matricula marca modelo")
      .sort({ createdAt: -1 })
      .lean();

    res.json({
      vehiculo: { _id: vehiculo._id, matricula: vehiculo.matricula, marca: vehiculo.marca, modelo: vehiculo.modelo },
      ordenes,
      presupuestos,
      albaranes,
      facturas,
      citas,
      valoraciones,
      cortesias,
      notasInternas: vehiculo.notasInternas ?? [],
    });
  } catch (err) {
    next(err);
  }
});

router.post("/vehiculos", async (req, res, next) => {
  try {
    const { matricula } = req.body;
    if (!matricula) return res.status(400).json({ error: "La matrícula es obligatoria" });
    const existente = await Vehiculo.findOne({ matricula: normalizarMatricula(matricula) });
    if (existente) return res.status(409).json({ error: "Ya existe un vehículo con esa matrícula" });
    const datos = { ...req.body, matricula: normalizarMatricula(matricula) };
    if (datos.cliente) {
      const cliente = await Cliente.findById(datos.cliente).lean();
      if (!cliente) return res.status(400).json({ error: "El cliente seleccionado no existe. Selecciona su ficha actual." });
      datos.clienteNombre = cliente.nombre;
    }
    const vehiculo = await Vehiculo.create(datos);
    res.status(201).json(vehiculo);
  } catch (err) {
    next(err);
  }
});

router.put("/vehiculos/:id", async (req, res, next) => {
  try {
    const { matricula, marca, modelo, bastidor, color, combustible, anio, km, tipo, cliente, clienteNombre, notas, fechaLlegada, fechaEntrega, renting } = req.body;
    let nombreCliente = clienteNombre;
    if (cliente) {
      const ficha = await Cliente.findById(cliente).lean();
      if (!ficha) return res.status(400).json({ error: "El cliente seleccionado no existe. Selecciona su ficha actual." });
      nombreCliente = ficha.nombre;
    }
    const vehiculo = await Vehiculo.findByIdAndUpdate(
      req.params.id,
      { matricula: matricula === undefined ? undefined : normalizarMatricula(matricula), marca, modelo, bastidor, color, combustible, anio, km, tipo, cliente, clienteNombre: nombreCliente, notas, fechaLlegada, fechaEntrega, renting },
      { new: true, omitUndefined: true, runValidators: true }
    );
    if (!vehiculo) return res.status(404).json({ error: "Vehículo no encontrado" });
    res.json(vehiculo);
  } catch (err) {
    next(err);
  }
});

// ---------- Notas internas del vehículo ----------
// Notas que no salen en impresos. Las marcadas como aviso saltan al abrir el
// historial del vehículo y al crear una cita con él.

router.post("/vehiculos/:id/notas-internas", async (req, res, next) => {
  try {
    const { texto, aviso } = req.body;
    if (!texto || !String(texto).trim()) {
      return res.status(400).json({ error: "El texto de la nota es obligatorio" });
    }
    const autor = req.usuario?.nombre || req.usuario?.email || "";
    const vehiculo = await Vehiculo.findByIdAndUpdate(
      req.params.id,
      { $push: { notasInternas: { texto: String(texto).trim(), aviso: Boolean(aviso), fecha: new Date(), autor } } },
      { new: true }
    );
    if (!vehiculo) return res.status(404).json({ error: "Vehículo no encontrado" });
    res.status(201).json(vehiculo.notasInternas);
  } catch (err) {
    next(err);
  }
});

router.put("/vehiculos/:id/notas-internas/:notaId", async (req, res, next) => {
  try {
    const { texto, aviso } = req.body;
    const cambios = {};
    if (texto !== undefined) {
      if (!String(texto).trim()) return res.status(400).json({ error: "El texto de la nota no puede quedar vacío" });
      cambios["notasInternas.$.texto"] = String(texto).trim();
    }
    if (aviso !== undefined) cambios["notasInternas.$.aviso"] = Boolean(aviso);
    const vehiculo = await Vehiculo.findOneAndUpdate(
      { _id: req.params.id, "notasInternas._id": req.params.notaId },
      { $set: cambios },
      { new: true }
    );
    if (!vehiculo) return res.status(404).json({ error: "Nota no encontrada" });
    res.json(vehiculo.notasInternas);
  } catch (err) {
    next(err);
  }
});

router.delete("/vehiculos/:id/notas-internas/:notaId", async (req, res, next) => {
  try {
    const vehiculo = await Vehiculo.findByIdAndUpdate(
      req.params.id,
      { $pull: { notasInternas: { _id: req.params.notaId } } },
      { new: true }
    );
    if (!vehiculo) return res.status(404).json({ error: "Vehículo no encontrado" });
    res.json(vehiculo.notasInternas);
  } catch (err) {
    next(err);
  }
});

router.post("/vehiculos/:id/cambio-titular", async (req, res, next) => {
  try {
    const motivo = String(req.body.motivo ?? "").trim();
    const tipo = req.body.tipo;
    if (motivo.length < 10 || !["correccion", "cambio_titular"].includes(tipo)) return res.status(400).json({ error: "Indica si es una corrección o un cambio de titular y explica el motivo (mínimo 10 caracteres)." });
    const anterior = await Vehiculo.findById(req.params.id).lean();
    if (!anterior) return res.status(404).json({ error: "Vehículo no encontrado" });
    if (anterior.archivado) return res.status(409).json({ error: "El vehículo está archivado." });
    if (String(anterior.cliente ?? "") !== String(req.body.clienteAnterior ?? "")) return res.status(409).json({ error: "El titular ha cambiado desde que abriste la ficha. Vuelve a cargarla." });
    const cliente = await Cliente.findOne({ _id: req.body.cliente, archivado: { $ne: true } });
    if (!cliente) return res.status(400).json({ error: "Elige una ficha de cliente activa de esta empresa." });
    if (String(anterior.cliente ?? "") === String(cliente._id)) return res.status(400).json({ error: "La ficha seleccionada ya es el titular actual." });
    const vehiculo = await Vehiculo.findOneAndUpdate(
      { _id: anterior._id, cliente: anterior.cliente ?? null, archivado: { $ne: true }, __v: anterior.__v },
      { $set: { cliente: cliente._id, clienteNombre: cliente.nombre }, $inc: { __v: 1 }, $push: { titularidades: { anterior: anterior.cliente ?? null, nuevo: cliente._id, tipo, motivo: motivo.slice(0, 2000), fecha: new Date(), usuario: String(req.usuario?.sub ?? "") } } },
      { new: true, runValidators: true, cambioTitularExplicito: true }
    );
    if (!vehiculo) return res.status(409).json({ error: "La ficha ha cambiado durante la operación. Recarga y revisa el titular antes de reintentar." });
    res.json({ ...vehiculo.toObject(), aviso: "Vínculo actualizado. No se han cambiado los clientes de las citas, órdenes ni documentos históricos." });
  } catch (error) { next(error); }
});

router.delete("/vehiculos/:id", async (req, res, next) => {
  try {
    const activos = await PrestamoCortesia.countDocuments({ vehiculo: req.params.id, estado: "activo" });
    if (activos) return res.status(409).json({ error: "No se puede archivar un vehículo con un préstamo activo. Registra primero su devolución." });
    const vehiculo = await archivarEntidad(Vehiculo, { _id: req.params.id }, req.body?.motivo || "Archivo solicitado desde el listado de vehículos");
    if (!vehiculo) return res.status(404).json({ error: "Vehículo no encontrado" });
    res.json({ ok: true, archivado: true, referencias: await referenciasEntidad("Vehiculo", vehiculo._id) });
  } catch (err) {
    next(err);
  }
});

// ---------- Órdenes de trabajo ----------

// Presupuestos abiertos del cliente, para la recepción rápida y la ficha de
// orden. Incluye las líneas para cargarlas en la OT al vincularlo.
router.get("/presupuestos-abiertos", async (req, res, next) => {
  try {
    if (!req.query.cliente) return res.json([]);
    const lista = await presupuestosAbiertosCliente(OrdenTrabajo, req.query.cliente, req.query.excluirOrden);
    res.json(lista);
  } catch (err) {
    next(err);
  }
});


router.get("/ordenes", async (req, res, next) => {
  try {
    const filtro = req.query.matricula || req.query.archivadas === "1" ? {} : { archivado: { $ne: true } };
    if (req.query.abiertas === "1") filtro.estado = { $in: ["recepcion", "en_curso"] };
    if (req.query.matricula) filtro.matricula = normalizarMatricula(req.query.matricula);
    // Tablero limpio (propuesta 15/10): con ?tablero=1, las órdenes ENTREGADAS
    // solo se muestran los 7 días siguientes a su entrega; después quedan
    // únicamente en el historial del vehículo (no se pierden). El resto de
    // llamadas (albaranes de compra, historial...) siguen viéndolo todo.
    if (req.query.tablero === "1") {
      filtro.$or = [
        { estado: { $ne: "entregado" } },
        { estado: "entregado", estadoActualizadoEn: { $gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } },
      ];
    }
    const lista = await OrdenTrabajo.find(filtro)
      .populate("aseguradora", "nombre")
      .populate("vehiculo", "marca modelo color")
      .populate("cliente", "nombre nif direccion telefono email")
      .sort({ estadoActualizadoEn: -1, createdAt: -1 })
      .limit(300);
    res.json(lista);
  } catch (err) {
    next(err);
  }
});

router.post("/ordenes", async (req, res, next) => {
  try {
    const { matricula } = req.body;
    if (!matricula) return res.status(400).json({ error: "La matrícula es obligatoria" });
    const ids = [...new Set([
      ...(Array.isArray(req.body.presupuestos) ? req.body.presupuestos : []),
      req.body.presupuesto,
    ].filter(Boolean).map(String))];
    const ptos = [];
    for (const id of ids) {
      const { presupuesto, error, codigo } = await validarPresupuestoVinculable(
        OrdenTrabajo, id, null, req.body.cliente
      );
      if (error) return res.status(codigo).json({ error });
      ptos.push(presupuesto);
    }

    const mat = normalizarMatricula(matricula);
    const valReciente = await valoracionUnivocaParaOrden(mat, req.body.numeroSiniestro, req.body.aseguradora);

    const lineasBody = Array.isArray(req.body.lineas) ? req.body.lineas.filter((l) => l.descripcion) : [];
    const orden = await crearOrden({
      ...req.body,
      motivo:
        req.body.motivo ||
        (valReciente
          ? `Siniestro ${valReciente.numeroSiniestro ?? valReciente.numero}` +
            (valReciente.compania ? ` · ${valReciente.compania}` : "")
          : undefined),
      aseguradora: req.body.aseguradora ?? valReciente?.aseguradora ?? undefined,
      numeroSiniestro: req.body.numeroSiniestro ?? valReciente?.numeroSiniestro ?? undefined,
      facturarA: req.body.facturarA ?? (valReciente?.aseguradora ? "aseguradora" : undefined),
      lineas: lineasBody.length ? lineasBody : lineasDesdeValoracion(valReciente),
      presupuesto: ptos[0]?._id,
      presupuestoNumero: ptos[0]?.serieNumero,
      presupuestos: ptos.map((p) => p._id),
      presupuestosNumeros: ptos.map((p) => p.serieNumero),
    });
    await Promise.all(ptos.map(marcarPresupuestoAceptado));

    // Enlazar las valoraciones con la orden recién creada.
    if (valReciente) {
      valReciente.orden = orden._id;
      valReciente.numeroOrden = orden.numero;
      await valReciente.save();
    }

    const sincronizado = await sincronizarHistorialVehiculo(orden);
    res.status(201).json({ ...orden.toObject(), ...(!sincronizado ? { aviso: "La orden está guardada, pero no se pudo actualizar la copia del historial. Vuelve a guardar para reintentarlo." } : {}) });
  } catch (err) {
    next(err);
  }
});

const camposRegistroRecepcion = { nombre: 160, documento: 40, domicilio: 300, telefono: 80 };

router.use("/ordenes/:id/registro-recepcion", (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  if (req.usuario?.rol !== "admin" && !req.usuario?.superadmin) {
    return res.status(403).json({ error: "El registro de recepción está reservado al administrador." });
  }
  if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.sendStatus(404);
  next();
});

router.get("/ordenes/:id/registro-recepcion", async (req, res, next) => {
  try {
    const orden = await OrdenTrabajo.findById(req.params.id).select("+registroRecepcion").lean();
    if (!orden) return res.sendStatus(404);
    res.json({ registro: orden.registroRecepcion ?? null, nombreAnotado: orden.personaRecepcion ?? "" });
  } catch (error) {
    next(error);
  }
});

router.put("/ordenes/:id/registro-recepcion", async (req, res, next) => {
  try {
    const { revision } = req.body ?? {};
    if (revision !== null && typeof revision !== "string") return res.sendStatus(400);
    const valores = {};
    for (const [campo, maximo] of Object.entries(camposRegistroRecepcion)) {
      const valor = req.body[campo];
      if (typeof valor !== "string" || valor.trim().length > maximo) {
        return res.status(400).json({ error: `Revisa el campo ${campo} (máximo ${maximo} caracteres).` });
      }
      valores[campo] = valor.trim();
    }
    if (!valores.nombre && Object.values(valores).some(Boolean)) {
      return res.status(400).json({ error: "Indica el nombre de la persona a la que pertenecen los datos." });
    }
    const orden = await OrdenTrabajo.findById(req.params.id).select("+registroRecepcion").lean();
    if (!orden) return res.sendStatus(404);
    const registro = orden.registroRecepcion;
    const conflicto = () => res.status(409).json({ error: "Otra persona actualizó el registro. Vuelve a abrirlo antes de guardar." });
    if ((registro?.revision ?? null) !== revision) return conflicto();
    const campos = Object.keys(valores).filter((campo) => valores[campo] !== (registro?.[campo] ?? ""));
    if (!campos.length) return res.json({ registro: registro ?? null });
    const cambios = Object.fromEntries(Object.entries({ ...valores, revision: randomUUID() })
      .map(([campo, valor]) => [`registroRecepcion.${campo}`, valor]));
    const actualizada = await OrdenTrabajo.findOneAndUpdate({ _id: orden._id, "registroRecepcion.revision": revision }, {
      $set: cambios,
      $push: { "registroRecepcion.cambios": { fecha: new Date(), usuario: req.usuario.nombre, cuenta: req.usuario.sub, campos } },
    }, { new: true, runValidators: true }).select("+registroRecepcion").lean();
    if (!actualizada) return conflicto();
    res.json({ registro: actualizada.registroRecepcion });
  } catch (error) {
    next(error);
  }
});

router.put("/ordenes/:id", async (req, res, next) => {
  try {
    const { estado, trabajos, motivo, km, clienteNombre, telefono, fechaEntregaPrevista, lineas } = req.body;
    if (estado !== undefined && !ESTADOS_OT.includes(estado)) {
      return res.status(400).json({ error: `Estado no válido. Válidos: ${ESTADOS_OT.join(", ")}` });
    }
    const cambios = { estado, trabajos, motivo, km, clienteNombre, telefono, fechaEntregaPrevista };
    const actual = await OrdenTrabajo.findById(req.params.id).lean();
    if (!actual) return res.status(404).json({ error: "Orden no encontrada" });
    const filtro = { _id: actual._id };
    const contactosEditados = ["personaRecepcion", "personaRecogida"].filter((campo) => req.body[campo] !== undefined);
    for (const campo of contactosEditados) {
      const valor = req.body[campo];
      if (!nombreContactoVehiculoValido(valor)) return res.status(400).json({ error: "El nombre del contacto debe tener como máximo 160 caracteres." });
      if (campo === "personaRecogida" && (estado ?? actual.estado) !== "entregado") {
        return res.status(400).json({ error: "La persona que recoge el vehículo se registra al entregarlo." });
      }
      const anterior = req.body[`${campo}Anterior`];
      if (anterior !== undefined && (anterior || null) !== (actual[campo] || null)) {
        return res.status(409).json({ error: "Otra persona ha actualizado este contacto. Vuelve a abrir la orden antes de guardar." });
      }
      filtro[campo] = actual[campo] ?? null;
      cambios[campo] = valor?.trim() || null;
    }
    if (contactosEditados.includes("personaRecogida")) filtro.estado = actual.estado;
    const { medioPagoFranquicia } = req.body;
    const importeFranquicia = req.body.franquicia === undefined
      ? actual.franquicia
      : Math.max(0, Number(req.body.franquicia) || 0);
    if (medioPagoFranquicia !== undefined) {
      if (medioPagoFranquicia !== null && !MEDIOS_PAGO_FRANQUICIA.includes(medioPagoFranquicia)) {
        return res.status(400).json({ error: "Medio de pago de la franquicia no válido" });
      }
      if (medioPagoFranquicia !== null && (!(importeFranquicia > 0) || (estado ?? actual.estado) !== "entregado")) {
        return res.status(400).json({ error: "Solo se puede registrar el medio de pago al entregar una orden con franquicia" });
      }
      cambios.medioPagoFranquicia = medioPagoFranquicia;
    }
    if (req.body.franquicia !== undefined) {
      cambios.franquicia = importeFranquicia;
      if (!importeFranquicia) cambios.medioPagoFranquicia = null;
    }
    if (req.body.vehiculo !== undefined || req.body.matricula !== undefined) {
      const vehiculo = req.body.vehiculo
        ? mongoose.isObjectIdOrHexString(req.body.vehiculo) && await Vehiculo.findById(req.body.vehiculo).select("matricula archivado").lean()
        : await Vehiculo.findOne({ matricula: normalizarMatricula(req.body.matricula) }).select("matricula archivado").lean();
      if (!vehiculo) return res.status(400).json({ error: "El vehículo seleccionado no existe. Elige uno de la lista." });
      if (String(vehiculo._id) !== String(actual.vehiculo) || vehiculo.matricula !== actual.matricula) {
        if (actual.factura) return res.status(409).json({ error: "No se puede cambiar el vehículo de una orden con factura vinculada." });
        if (vehiculo.archivado) return res.status(409).json({ error: "No se puede trasladar la orden a un vehículo archivado." });
        Object.assign(filtro, { factura: null, vehiculo: actual.vehiculo ?? null, matricula: actual.matricula });
        cambios.vehiculo = vehiculo._id;
        cambios.matricula = vehiculo.matricula;
      }
    }
    if (req.body.cliente) {
      const cliente = await Cliente.findById(req.body.cliente).lean();
      if (!cliente) return res.status(400).json({ error: "El cliente seleccionado ya no existe. Selecciona su ficha actual." });
      cambios.clienteNombre = cliente.nombre;
    }
    if (estado !== undefined && actual.estado !== estado) {
      cambios.estadoActualizadoEn = new Date();
    }
    if (req.body.notasInternas !== undefined) cambios.notasInternas = req.body.notasInternas || null;
    if (req.body.fechaEntrada !== undefined) {
      cambios.fechaEntrada = req.body.fechaEntrada ? new Date(req.body.fechaEntrada) : null;
    }
    if (req.body.cliente !== undefined) cambios.cliente = req.body.cliente || null;
    if (req.body.presupuestos !== undefined || req.body.presupuesto !== undefined) {
      const ids = [...new Set([
        ...(Array.isArray(req.body.presupuestos) ? req.body.presupuestos : []),
        req.body.presupuesto,
      ].filter(Boolean).map(String))];
      if (ids.length === 0) {
        cambios.presupuesto = null;
        cambios.presupuestoNumero = null;
        cambios.presupuestos = [];
        cambios.presupuestosNumeros = [];
      } else {
        let clienteEfectivo = req.body.cliente;
        if (clienteEfectivo === undefined) {
          clienteEfectivo = (await OrdenTrabajo.findById(req.params.id).lean())?.cliente;
        }
        const ptos = [];
        for (const id of ids) {
          const { presupuesto: pto, error: errPto, codigo } = await validarPresupuestoVinculable(
            OrdenTrabajo, id, req.params.id, clienteEfectivo
          );
          if (errPto) return res.status(codigo).json({ error: errPto });
          ptos.push(pto);
        }
        cambios.presupuesto = ptos[0]._id;
        cambios.presupuestoNumero = ptos[0].serieNumero;
        cambios.presupuestos = ptos.map((p) => p._id);
        cambios.presupuestosNumeros = ptos.map((p) => p.serieNumero);
        await Promise.all(ptos.map(marcarPresupuestoAceptado));
      }
    }
    if (Array.isArray(lineas)) {
      cambios.lineas = lineas.filter((l) => l.descripcion);
      cambios.total = calcularTotales(cambios.lineas).total;
    }
    // Compañía aseguradora y a quién se factura (cliente o compañía).
    if (req.body.aseguradora !== undefined) {
      cambios.aseguradora = req.body.aseguradora || null;
      if (!cambios.aseguradora) cambios.facturarA = "cliente";
    }
    if (req.body.numeroSiniestro !== undefined) {
      cambios.numeroSiniestro = req.body.numeroSiniestro?.trim() || null;
    }
    if (req.body.facturarA !== undefined) {
      if (!["cliente", "aseguradora"].includes(req.body.facturarA)) {
        return res.status(400).json({ error: "facturarA debe ser cliente o aseguradora" });
      }
      cambios.facturarA = req.body.facturarA;
    }
    if (cambios.facturarA === "aseguradora") {
      const ref = cambios.aseguradora ?? (await OrdenTrabajo.findById(req.params.id).lean())?.aseguradora;
      if (!ref) return res.status(400).json({ error: "Para facturar a la compañía primero elige la aseguradora" });
    }
    // Entrega del vehículo terminado: fecha/hora, fotos y aviso al cliente.
    if (req.body.entrega !== undefined) {
      const e = req.body.entrega ?? {};
      const MEDIOS = ["telefono", "whatsapp", "sms", "email", "en_persona"];
      cambios.entrega = {
        ...(e.fecha ? { fecha: new Date(e.fecha) } : {}),
        // Hora real de entrega al cliente (propuesta Montiel 16/10): se
        // guarda aparte de la finalización para no perder ninguna de las dos.
        ...(e.fechaEntrega ? { fechaEntrega: new Date(e.fechaEntrega) } : {}),
        clienteAvisado: !!e.clienteAvisado,
        ...(e.clienteAvisado
          ? {
              avisoFecha: e.avisoFecha ? new Date(e.avisoFecha) : new Date(),
              ...(MEDIOS.includes(e.avisoMedio) ? { avisoMedio: e.avisoMedio } : {}),
            }
          : {}),
        fotos: Array.isArray(e.fotos) ? e.fotos : [],
        // Tareas pendientes pese a la entrega (propuesta 15/10).
        ...(typeof e.notas === "string" ? { notas: e.notas.slice(0, 2000) } : {}),
      };
    }
    const orden = await OrdenTrabajo.findOneAndUpdate(filtro, cambios, { new: true, omitUndefined: true, runValidators: true });
    if (!orden && contactosEditados.length) return res.status(409).json({ error: "La orden ha cambiado. Vuelve a abrirla antes de guardar el contacto." });
    if (!orden && cambios.vehiculo) return res.status(409).json({ error: "La orden ha cambiado mientras la editabas. Vuelve a abrirla antes de cambiar el vehículo." });
    if (!orden) return res.status(404).json({ error: "Orden no encontrada" });
    const sincronizado = await sincronizarHistorialVehiculo(orden, actual.vehiculo);
    res.json({ ...orden.toObject(), ...(!sincronizado ? { aviso: "La orden está guardada, pero no se pudo actualizar la copia del historial. Vuelve a guardar para reintentarlo." } : {}) });
  } catch (err) {
    next(err);
  }
});

// Guarda la valoración/peritación original junto a la orden. El PDF se
// almacena mediante el adaptador para que funcione igual en disco o R2/S3.
router.post(
  "/ordenes/:id/valoracion-pdf",
  [subidaPdf.single("archivo"), contextoTrasSubida],
  async (req, res, next) => {
    try {
      if (!req.file) return res.status(400).json({ error: "Selecciona un PDF" });
      if (req.file.mimetype !== "application/pdf") {
        return res.status(400).json({ error: "Solo se admite un archivo PDF" });
      }
      const orden = await OrdenTrabajo.findById(req.params.id);
      if (!orden) return res.status(404).json({ error: "Orden no encontrada" });
      if (orden.valoracionPdf?.ruta) await borrarSubida(orden.valoracionPdf.ruta).catch(() => {});
      const nombre = String(req.file.originalname || "valoracion.pdf").slice(0, 180);
      const remoto = `uploads/${slugActual()}/taller/valoraciones/ot-${orden._id}-${Date.now()}.pdf`;
      await guardarArchivo(remoto, req.file.buffer, "application/pdf");
      orden.valoracionPdf = {
        ruta: urlPublica(remoto),
        nombre,
        tipo: "application/pdf",
        tamano: req.file.size,
        fecha: new Date(),
      };
      await orden.save();
      res.status(201).json(orden.valoracionPdf);
    } catch (err) {
      next(err);
    }
  }
);

router.delete("/ordenes/:id/valoracion-pdf", async (req, res, next) => {
  try {
    const orden = await OrdenTrabajo.findById(req.params.id);
    if (!orden) return res.status(404).json({ error: "Orden no encontrada" });
    if (orden.valoracionPdf?.ruta) await borrarSubida(orden.valoracionPdf.ruta).catch(() => {});
    orden.valoracionPdf = undefined;
    await orden.save();
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Genera la factura (borrador) de la OT: el cobro y la emisión VeriFactu
// se hacen desde Ventas, como cualquier otra factura.
// Si la OT se factura a la aseguradora, la factura va a nombre de la compañía
// (ficha de cliente auto-creada) y con sus descuentos negociados aplicados.
router.post("/ordenes/:id/facturar", async (req, res, next) => {
  try {
    const orden = await OrdenTrabajo.findById(req.params.id);
    if (!orden) return res.status(404).json({ error: "Orden no encontrada" });
    if (orden.factura) return res.status(409).json({ error: "Esta orden ya tiene factura" });
    if (!["finalizado", "entregado"].includes(orden.estado)) {
      return res.status(409).json({ error: "La orden debe estar finalizada para facturarla" });
    }
    let lineas = (orden.lineas ?? []).filter((l) => l.descripcion);
    if (lineas.length === 0) {
      return res.status(400).json({ error: "La orden no tiene líneas de facturación" });
    }

    let aseguradora = null;
    let clienteId = orden.cliente;
    let detalleFactura = `Orden de trabajo ${orden.numero} · ${orden.matricula}`;

    if (orden.facturarA === "aseguradora") {
      if (!orden.aseguradora) {
        return res.status(400).json({ error: "La orden se factura a la compañía pero no tiene aseguradora" });
      }
      aseguradora = await Aseguradora.findById(orden.aseguradora);
      if (!aseguradora) return res.status(404).json({ error: "La aseguradora ya no existe" });

      // Ficha de cliente de la compañía: se reutiliza o se crea la 1ª vez.
      clienteId = aseguradora.cliente;
      if (!clienteId) return res.status(409).json({ error: "Selecciona la ficha de cliente de la aseguradora antes de facturar. No se crean ni enlazan fichas por nombre." });

      // Descuentos negociados: el global manda; si no, por tipo de línea.
      lineas = lineas.map((l) => {
        const plana = l.toObject();
        const dto =
          aseguradora.dtoTotal > 0
            ? aseguradora.dtoTotal
            : plana.tipo === "material"
              ? aseguradora.dtoMateriales
              : plana.tipo === "mano_obra"
                ? aseguradora.dtoManoObra
                : 0;
        if (!dto) return plana;
        return { ...plana, precioUnitario: Math.round(plana.precioUnitario * (1 - dto / 100) * 100) / 100 };
      });

      detalleFactura += orden.numeroSiniestro
        ? ` · Siniestro ${orden.numeroSiniestro} (${aseguradora.nombre})`
        : ` · ${aseguradora.nombre}`;

      // Franquicia del seguro: la paga el cliente, así que se descuenta de
      // la factura a la compañía con una línea negativa (IVA incluido).
      if (Number(orden.franquicia) > 0) {
        const franquicia = Number(orden.franquicia);
        const baseFranquicia = Math.round((franquicia / 1.21) * 100) / 100;
        lineas.push({
          descripcion: `Franquicia a cargo del cliente${orden.numeroSiniestro ? ` (siniestro ${orden.numeroSiniestro})` : ""}`,
          detalle: `El cliente abona ${franquicia.toFixed(2)} € (IVA incluido) de franquicia; la compañía paga el resto.`,
          cantidad: 1,
          precioUnitario: -baseFranquicia,
          iva: 21,
        });
        detalleFactura += ` · Franquicia cliente ${franquicia.toFixed(2)} €`;
      }
    }

    const destinatario = clienteId && await Cliente.findOne({ _id: clienteId, archivado: { $ne: true } }).select("nif").lean();
    if (!destinatario || !validarNIF(destinatario.nif)) {
      return res.status(409).json({ error: "Para facturar esta orden, selecciona una ficha activa del destinatario con NIF válido." });
    }

    const empresa = await Empresa.findOne();
    const totales = calcularTotales(lineas);
    // Copia de los datos del taller dentro de la factura: si la orden se
    // borra en el futuro, la factura se reimprime igual de completa.
    const vehDoc = orden.vehiculo ? await Vehiculo.findById(orden.vehiculo).lean() : null;
    const asegNombre =
      aseguradora?.nombre ??
      (orden.aseguradora ? (await Aseguradora.findById(orden.aseguradora).lean())?.nombre : undefined);
    const factura = await FacturaVenta.create({
      empresa: empresa?._id,
      cliente: clienteId,
      lineas,
      ...totales,
      descripcion: detalleFactura,
      matricula: orden.matricula || undefined,
      taller: {
        vehiculo: vehDoc ? [vehDoc.marca, vehDoc.modelo].filter(Boolean).join(" ") : undefined,
        orden: orden.numero,
        aseguradora: asegNombre || undefined,
        siniestro: orden.numeroSiniestro || undefined,
        km: orden.km ?? undefined,
        fechaEntrada: orden.fechaEntrada ?? undefined,
      },
      // Vencimiento al contado (mismo día): si se quiere aplazado, se
      // cambia en la factura. Nunca 30 días por defecto (misma regla que
      // el formulario de ventas).
      vencimiento: new Date(),
      origen: {
        ordenTrabajo: orden._id,
        presupuesto: orden.presupuesto || orden.presupuestos?.[0] || undefined,
        presupuestos: [...new Set([
          ...(orden.presupuestos ?? []).map(String),
          orden.presupuesto ? String(orden.presupuesto) : null,
        ].filter(Boolean))],
      },
    });

    orden.factura = factura._id;
    orden.total = totales.total;
    await orden.save();

    const idsPresupuestos = [...new Set([
      ...(orden.presupuestos ?? []).map(String),
      orden.presupuesto ? String(orden.presupuesto) : null,
    ].filter(Boolean))];
    if (idsPresupuestos.length > 0) {
      await Presupuesto.updateMany({ _id: { $in: idsPresupuestos } }, {
        estado: "facturado",
        facturaVenta: factura._id,
      });
    }

    res.status(201).json({ orden, factura });
  } catch (err) {
    next(err);
  }
});

router.delete("/ordenes/:id", async (req, res, next) => {
  try {
    const orden = await OrdenTrabajo.findById(req.params.id);
    if (!orden) return res.status(404).json({ error: "Orden no encontrada" });
    await archivarEntidad(OrdenTrabajo, { _id: orden._id }, req.body?.motivo || "Archivo solicitado desde el listado de órdenes");
    res.json({ ok: true, archivado: true, teniaFactura: Boolean(orden.factura) });
  } catch (err) {
    next(err);
  }
});

// ---------- Recepción digital: fotos del estado + firma del cliente ----------

// Vuelca la recepción de la OT en el historial del vehículo: una entrada por
// orden con sus fotos del estado, que se actualiza al subir o quitar fotos.
async function sincronizarHistorialVehiculo(orden, vehiculoAnterior) {
  if (!orden.vehiculo) return true;
  try {
    const entrada = {
      fecha: orden.fechaEntrada ?? orden.createdAt ?? new Date(),
      numeroOrden: orden.numero,
      orden: orden._id,
      motivo: orden.motivo ?? "",
      km: orden.km ?? null,
      fotos: orden.recepcionDigital?.fotos ?? [],
    };
    const actualizado = await Vehiculo.updateOne(
      { _id: orden.vehiculo, "historial.orden": orden._id },
      { $set: Object.fromEntries(Object.entries(entrada).map(([clave, valor]) => [`historial.$.${clave}`, valor])) }
    );
    if (!actualizado.matchedCount) {
      const insertado = await Vehiculo.updateOne(
        { _id: orden.vehiculo, "historial.orden": { $ne: orden._id } },
        { $push: { historial: entrada } }
      );
      if (!insertado.matchedCount && !(await Vehiculo.exists({ _id: orden.vehiculo, "historial.orden": orden._id }))) return false;
    }
    if (vehiculoAnterior && String(vehiculoAnterior) !== String(orden.vehiculo)) {
      await Vehiculo.updateOne({ _id: vehiculoAnterior }, { $pull: { historial: { orden: orden._id } } });
    }
    return true;
  } catch (err) {
    console.error("No se pudo sincronizar el historial de la orden", String(orden._id), err.message);
    return false;
  }
}

// Sube fotos del estado del vehículo (móvil/tableta, cámara o galería).
const rutasFotosRecepcion = [subidaFotos.array("fotos", 12), contextoTrasSubida];
router.post("/ordenes/:id/recepcion/fotos", rutasFotosRecepcion, async (req, res, next) => {
  try {
    const orden = await OrdenTrabajo.findById(req.params.id);
    if (!orden) return res.status(404).json({ error: "Orden no encontrada" });
    if (!req.files?.length) return res.status(400).json({ error: "No llegó ninguna foto" });
    const slug = slugActual();
    const rutas = [];
    for (const f of req.files) {
      if (!f.mimetype.startsWith("image/")) continue;
      const ext = f.mimetype === "image/png" ? ".png" : ".jpg";
      const archivo = `ot-${orden._id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`;
      const remoto = `uploads/${slug}/taller/${archivo}`;
      await guardarArchivo(remoto, f.buffer, f.mimetype);
      rutas.push(urlPublica(remoto));
    }
    orden.recepcionDigital = orden.recepcionDigital ?? {};
    orden.recepcionDigital.fotos = [...(orden.recepcionDigital.fotos ?? []), ...rutas];
    await orden.save();
    await sincronizarHistorialVehiculo(orden);
    res.status(201).json(orden.recepcionDigital);
  } catch (err) {
    next(err);
  }
});

// Quita una foto de la recepción (body: { ruta }).
router.delete("/ordenes/:id/recepcion/fotos", async (req, res, next) => {
  try {
    const { ruta } = req.body;
    const orden = await OrdenTrabajo.findById(req.params.id);
    if (!orden) return res.status(404).json({ error: "Orden no encontrada" });
    const fotos = orden.recepcionDigital?.fotos ?? [];
    if (!fotos.includes(ruta)) return res.status(404).json({ error: "Foto no encontrada" });
    orden.recepcionDigital.fotos = fotos.filter((f) => f !== ruta);
    await orden.save();
    await borrarSubida(ruta).catch(() => {});
    await sincronizarHistorialVehiculo(orden);
    res.json(orden.recepcionDigital);
  } catch (err) {
    next(err);
  }
});

// Firma del cliente en la recepción: nombre + DNI de quien deja el vehículo
// y la imagen dibujada en pantalla. Se puede repetir (corrige errores).
router.post("/ordenes/:id/recepcion/firma", async (req, res, next) => {
  try {
    const { nombre, dni, imagen } = req.body;
    if (!String(nombre ?? "").trim()) {
      return res.status(400).json({ error: "El nombre de quien firma es obligatorio" });
    }
    if (!validarNIF(dni)) {
      return res.status(400).json({ error: "El DNI/NIE de quien firma no es válido" });
    }
    const m = String(imagen ?? "").match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
    if (!m) return res.status(400).json({ error: "La firma es obligatoria" });
    const buffer = Buffer.from(m[1], "base64");
    if (buffer.length > 300 * 1024) {
      return res.status(400).json({ error: "Imagen de firma demasiado grande" });
    }
    const orden = await OrdenTrabajo.findById(req.params.id);
    if (!orden) return res.status(404).json({ error: "Orden no encontrada" });
    const archivo = `ot-${orden._id}.png`;
    const remoto = `uploads/${slugActual()}/firmas/${archivo}`;
    await guardarArchivo(remoto, buffer, "image/png");
    orden.recepcionDigital = orden.recepcionDigital ?? {};
    orden.recepcionDigital.firma = {
      nombre: String(nombre).trim(),
      dni: normalizarNIF(dni),
      imagen: urlPublica(remoto),
      fecha: new Date(),
    };
    await orden.save();
    res.json(orden.recepcionDigital.firma);
  } catch (err) {
    next(err);
  }
});

// Fotos del vehículo ya terminado (al pasar a finalizado): documentan el
// trabajo hecho y quedan junto a la entrega.
router.post("/ordenes/:id/entrega/fotos", rutasFotosRecepcion, async (req, res, next) => {
  try {
    const orden = await OrdenTrabajo.findById(req.params.id);
    if (!orden) return res.status(404).json({ error: "Orden no encontrada" });
    if (!req.files?.length) return res.status(400).json({ error: "No llegó ninguna foto" });
    const slug = slugActual();
    const rutas = [];
    for (const f of req.files) {
      if (!f.mimetype.startsWith("image/")) continue;
      const ext = f.mimetype === "image/png" ? ".png" : ".jpg";
      const archivo = `ot-ent-${orden._id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`;
      const remoto = `uploads/${slug}/taller/${archivo}`;
      await guardarArchivo(remoto, f.buffer, f.mimetype);
      rutas.push(urlPublica(remoto));
    }
    orden.entrega = orden.entrega ?? {};
    orden.entrega.fotos = [...(orden.entrega.fotos ?? []), ...rutas];
    await orden.save();
    res.status(201).json(orden.entrega);
  } catch (err) {
    next(err);
  }
});

// Quita una foto de la entrega (body: { ruta }).
router.delete("/ordenes/:id/entrega/fotos", async (req, res, next) => {
  try {
    const { ruta } = req.body;
    const orden = await OrdenTrabajo.findById(req.params.id);
    if (!orden) return res.status(404).json({ error: "Orden no encontrada" });
    const fotos = orden.entrega?.fotos ?? [];
    if (!fotos.includes(ruta)) return res.status(404).json({ error: "Foto no encontrada" });
    orden.entrega.fotos = fotos.filter((f) => f !== ruta);
    await orden.save();
    await borrarSubida(ruta).catch(() => {});
    res.json(orden.entrega);
  } catch (err) {
    next(err);
  }
});

/**
 * Recepción exprés: alta del vehículo (si no existe) + apertura de la OT
 * en un solo paso, con cliente existente o datos sueltos del cliente.
 */
router.post("/recepcion", async (req, res, next) => {
  try {
    const { matricula, marca, modelo, km, clienteId, nombreCliente, telefono, trabajos, motivo, presupuestoId, reasignarCliente, citaId, personaRecepcion } = req.body;
    if (!matricula) return res.status(400).json({ error: "La matrícula es obligatoria" });
    if (personaRecepcion !== undefined && !nombreContactoVehiculoValido(personaRecepcion)) {
      return res.status(400).json({ error: "El nombre del contacto debe tener como máximo 160 caracteres." });
    }

    // Si la recepción nace de una cita, la orden hereda de ella la
    // compañía, el siniestro y la franquicia (salvo que la valoración
    // del vehículo mande, que es dato más completo).
    let citaOrigen = null;
    if (citaId) {
      citaOrigen = await Cita.findOne({ _id: citaId, ambito: "taller" }).lean();
      if (!citaOrigen) return res.status(404).json({ error: "Cita no encontrada" });
    }

    let nombreFinal = nombreCliente || undefined;
    if (clienteId) {
      const cliente = await Cliente.findById(clienteId).lean();
      if (!cliente) return res.status(404).json({ error: "Cliente no encontrado" });
      nombreFinal = cliente.nombre;
    }

    // Presupuesto abierto del cliente que se incluye en la orden: se vincula
    // y sus líneas (mano de obra y materiales) se cargan en la OT.
    let pto = null;
    if (presupuestoId) {
      const { presupuesto, error, codigo } = await validarPresupuestoVinculable(OrdenTrabajo, presupuestoId, null, clienteId);
      if (error) return res.status(codigo).json({ error });
      pto = presupuesto;
    }

    const mat = normalizarMatricula(matricula);
    const existente = await Vehiculo.findOne({ matricula: mat });

    // Si se pide reasignar un vehículo existente a otro cliente, lo aplicamos
    // antes de seguir; si no, conservamos el cliente anterior.
    let vehiculo;
    if (existente && citaId) {
      vehiculo = await Vehiculo.findByIdAndUpdate(existente._id, { marca, modelo, km }, { new: true, omitUndefined: true });
    } else if (existente && reasignarCliente && clienteId && String(existente.cliente) !== String(clienteId)) {
      vehiculo = await Vehiculo.findByIdAndUpdate(
        existente._id,
        { marca, modelo, km, cliente: clienteId, clienteNombre: nombreFinal },
        { new: true, omitUndefined: true }
      );
    } else {
      vehiculo = await Vehiculo.findOneAndUpdate(
        { matricula: mat },
        { marca, modelo, km, cliente: clienteId || undefined, clienteNombre: nombreFinal },
        { new: true, upsert: true, omitUndefined: true, setDefaultsOnInsert: true }
      );
    }

    const valReciente = await valoracionUnivocaParaOrden(mat, citaOrigen?.numeroSiniestro, citaOrigen?.aseguradora);

    const orden = await crearOrden({
      matricula: mat,
      vehiculo: vehiculo._id,
      cliente: clienteId || undefined,
      clienteNombre: nombreFinal,
      telefono,
      trabajos,
      motivo,
      km,
      citaRecepcion: citaOrigen ? {
        cita: citaOrigen._id,
        nombre: citaOrigen.clienteNombre || nombreFinal,
        fecha: citaOrigen.fecha,
        hora: citaOrigen.hora,
      } : undefined,
      personaRecepcion: personaRecepcion === undefined
        ? citaOrigen?.clienteNombre?.trim().slice(0, 160)
        : personaRecepcion?.trim() || null,
      aseguradora: valReciente?.aseguradora ?? citaOrigen?.aseguradora ?? undefined,
      numeroSiniestro: valReciente?.numeroSiniestro ?? citaOrigen?.numeroSiniestro ?? undefined,
      facturarA: (valReciente?.aseguradora || citaOrigen?.aseguradora) ? "aseguradora" : undefined,
      franquicia: Number(req.body.franquicia) > 0 ? Number(req.body.franquicia) : (citaOrigen?.franquicia || undefined),
      presupuesto: pto?._id,
      presupuestoNumero: pto?.serieNumero,
      lineas: pto ? pto.lineas.map((l) => l.toObject?.() ?? l) : lineasDesdeValoracion(valReciente),
    });

    if (pto) await marcarPresupuestoAceptado(pto);

    // Enlazar las valoraciones con la orden recién creada (igual que al
    // crear la orden desde la propia valoración).
    if (valReciente) {
      valReciente.orden = orden._id;
      valReciente.numeroOrden = orden.numero;
      await valReciente.save();
    }

    await sincronizarHistorialVehiculo(orden);

    res.status(201).json({ vehiculo, orden });
  } catch (err) {
    next(err);
  }
});

// ---------- Operarios y tiempos ----------
router.get("/operarios", async (req, res, next) => {
  try {
    const lista = await Operario.find().sort({ nombre: 1 }).limit(200);
    res.json(lista);
  } catch (err) {
    next(err);
  }
});

// Informe de productividad: horas invertidas por operario (registradas en
// las OT) vs horas facturadas (líneas de mano de obra de facturas emitidas).
router.get("/operarios/informe", async (req, res, next) => {
  try {
    const desde = diaLocal(req.query.desde) ?? (() => {
      const d = new Date();
      d.setDate(1);
      d.setHours(0, 0, 0, 0);
      return d;
    })();
    const hasta = finDia(diaLocal(req.query.hasta) ?? new Date());

    const [operarios, invertidas, facturadas] = await Promise.all([
      Operario.find().lean(),
      OrdenTrabajo.aggregate([
        { $unwind: "$tiempos" },
        { $match: { "tiempos.fecha": { $gte: desde, $lte: hasta } } },
        { $group: { _id: "$tiempos.operario", horas: { $sum: "$tiempos.horas" } } },
      ]),
      FacturaVenta.aggregate([
        { $match: { estado: "emitida", fechaExpedicion: { $gte: desde, $lte: hasta } } },
        { $unwind: "$lineas" },
        { $match: { "lineas.tipo": "mano_obra" } },
        {
          $group: {
            _id: null,
            horas: { $sum: "$lineas.cantidad" },
            importe: { $sum: { $multiply: ["$lineas.cantidad", "$lineas.precioUnitario"] } },
          },
        },
      ]),
    ]);

    const redondear = (n) => Math.round((Number(n) || 0) * 100) / 100;
    const porId = Object.fromEntries(invertidas.map((x) => [String(x._id), x.horas]));
    const porOperario = operarios.map((op) => {
      const horas = redondear(porId[String(op._id)]);
      return {
        operario: op._id,
        nombre: op.nombre,
        especialidad: op.especialidad,
        costeHora: op.costeHora ?? 0,
        horas,
        coste: redondear(horas * (op.costeHora ?? 0)),
      };
    });
    const totalInvertidas = redondear(porOperario.reduce((s, x) => s + x.horas, 0));
    const totalCoste = redondear(porOperario.reduce((s, x) => s + x.coste, 0));
    res.json({
      desde,
      hasta,
      porOperario,
      invertidas: totalInvertidas,
      costeInvertidas: totalCoste,
      facturadas: {
        horas: redondear(facturadas[0]?.horas),
        importe: redondear(facturadas[0]?.importe),
      },
    });
  } catch (err) {
    next(err);
  }
});

router.post("/operarios", async (req, res, next) => {
  try {
    const { nombre } = req.body;
    if (!nombre?.trim()) return res.status(400).json({ error: "El nombre es obligatorio" });
    const operario = await Operario.create({
      nombre: nombre.trim(),
      especialidad: req.body.especialidad?.trim() || undefined,
      costeHora: Number(req.body.costeHora) || 0,
      telefono: req.body.telefono?.trim() || undefined,
      email: req.body.email?.trim() || undefined,
      situacion: ["alta", "prueba", "baja"].includes(req.body.situacion) ? req.body.situacion : undefined,
      fechaAlta: req.body.fechaAlta || undefined,
      fechaBaja: req.body.fechaBaja || undefined,
      notas: req.body.notas?.trim() || undefined,
    });
    res.status(201).json(operario);
  } catch (err) {
    next(err);
  }
});

router.put("/operarios/:id", async (req, res, next) => {
  try {
    const { nombre, especialidad, costeHora, activo } = req.body;
    const operario = await Operario.findByIdAndUpdate(
      req.params.id,
      {
        nombre: nombre?.trim(),
        especialidad,
        costeHora: costeHora !== undefined ? Number(costeHora) : undefined,
        activo,
        telefono: req.body.telefono !== undefined ? (req.body.telefono?.trim() || null) : undefined,
        email: req.body.email !== undefined ? (req.body.email?.trim() || null) : undefined,
        situacion: ["alta", "prueba", "baja"].includes(req.body.situacion) ? req.body.situacion : undefined,
        fechaAlta: req.body.fechaAlta !== undefined ? (req.body.fechaAlta || null) : undefined,
        fechaBaja: req.body.fechaBaja !== undefined ? (req.body.fechaBaja || null) : undefined,
        notas: req.body.notas !== undefined ? (req.body.notas?.trim() || null) : undefined,
      },
      { new: true, omitUndefined: true }
    );
    if (!operario) return res.status(404).json({ error: "Operario no encontrado" });
    res.json(operario);
  } catch (err) {
    next(err);
  }
});

// Curriculum del operario: el impreso que traen en mano. PDF o imagen,
// máximo 15 MB; se guarda en la carpeta del tenant y sustituye al anterior.
const subidaCurriculum = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
});

router.post(
  "/operarios/:id/curriculum",
  [subidaCurriculum.single("archivo"), contextoTrasSubida],
  async (req, res, next) => {
    try {
      const operario = await Operario.findById(req.params.id);
      if (!operario) return res.status(404).json({ error: "Operario no encontrado" });
      if (!req.file) return res.status(400).json({ error: "No llegó ningún archivo" });
      const esPdf = req.file.mimetype === "application/pdf";
      if (!esPdf && !req.file.mimetype.startsWith("image/")) {
        return res.status(400).json({ error: "Solo se admite PDF o una imagen" });
      }
      const ext = esPdf ? ".pdf" : req.file.mimetype === "image/png" ? ".png" : ".jpg";
      const slug = slugActual();
      const archivo = `ope-${operario._id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`;
      const remoto = `uploads/${slug}/taller/operarios/${archivo}`;
      await guardarArchivo(remoto, req.file.buffer, req.file.mimetype);
      // El curriculum anterior (si había) se borra del almacenamiento.
      if (operario.curriculum?.url) await borrarSubida(operario.curriculum.url).catch(() => {});
      operario.curriculum = {
        url: urlPublica(remoto),
        nombre: req.file.originalname || archivo,
        fecha: new Date(),
      };
      await operario.save();
      res.status(201).json(operario.curriculum);
    } catch (err) {
      next(err);
    }
  }
);

// Quita el curriculum del operario y borra el archivo.
router.delete("/operarios/:id/curriculum", async (req, res, next) => {
  try {
    const operario = await Operario.findById(req.params.id);
    if (!operario) return res.status(404).json({ error: "Operario no encontrado" });
    if (!operario.curriculum?.url) return res.status(404).json({ error: "Sin curriculum" });
    await borrarSubida(operario.curriculum.url).catch(() => {});
    operario.curriculum = undefined;
    await operario.save();
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.delete("/operarios/:id", async (req, res, next) => {
  try {
    const conTiempos = await OrdenTrabajo.countDocuments({ "tiempos.operario": req.params.id });
    if (conTiempos > 0) {
      return res.status(409).json({ error: `Tiene horas registradas en ${conTiempos} orden(es): mejor desactívalo` });
    }
    const operario = await Operario.findByIdAndDelete(req.params.id);
    if (!operario) return res.status(404).json({ error: "Operario no encontrado" });
    // Su curriculum (si había) también se borra del almacenamiento.
    if (operario.curriculum?.url) await borrarSubida(operario.curriculum.url).catch(() => {});
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Registro de horas dentro de una orden de trabajo.
router.post("/ordenes/:id/tiempos", async (req, res, next) => {
  try {
    const orden = await OrdenTrabajo.findById(req.params.id);
    if (!orden) return res.status(404).json({ error: "Orden no encontrada" });
    const operario = await Operario.findById(req.body.operarioId).lean();
    if (!operario) return res.status(400).json({ error: "Elige el operario" });
    const horas = Number(req.body.horas);
    if (!horas || horas <= 0) return res.status(400).json({ error: "Las horas deben ser mayores que 0" });

    orden.tiempos.push({
      operario: operario._id,
      operarioNombre: operario.nombre,
      fecha: req.body.fecha ? new Date(req.body.fecha) : new Date(),
      horas,
      nota: req.body.nota?.trim() || undefined,
    });
    await orden.save();
    res.status(201).json(orden);
  } catch (err) {
    next(err);
  }
});

router.delete("/ordenes/:id/tiempos/:tiempoId", async (req, res, next) => {
  try {
    const orden = await OrdenTrabajo.findByIdAndUpdate(
      req.params.id,
      { $pull: { tiempos: { _id: req.params.tiempoId } } },
      { new: true }
    );
    if (!orden) return res.status(404).json({ error: "Orden no encontrada" });
    res.json(orden);
  } catch (err) {
    next(err);
  }
});

// Planning semanal: OTs vivas colocadas en su fecha prometida (o entrada si
// no tiene) + préstamos de cortesía activos (salida → devolución prevista).
router.get("/planning", async (req, res, next) => {
  try {
    const desde = diaLocal(req.query.desde);
    const hasta = diaLocal(req.query.hasta);
    if (!desde || !hasta) return res.status(400).json({ error: "Faltan desde/hasta" });
    const fin = finDia(hasta);

    const [ordenes, prestamos] = await Promise.all([
      OrdenTrabajo.find({ estado: { $in: ["recepcion", "en_curso", "finalizado"] } })
        .select("numero matricula clienteNombre estado fechaEntrada fechaPrometida trabajos")
        .lean(),
      PrestamoCortesia.find({ estado: { $ne: "devuelto" } })
        .populate("vehiculo", "matricula marca modelo")
        .lean(),
    ]);

    const dentro = (f) => f && f >= desde && f <= fin;
    const ordenesSemana = ordenes
      .map((o) => ({
        ...o,
        dia: o.fechaPrometida ?? o.fechaEntrada,
        porPromesa: Boolean(o.fechaPrometida),
      }))
      .filter((o) => dentro(o.dia));

    const prestamosSemana = prestamos
      .map((p) => ({ ...p, fechaFinEfectiva: p.fechaPrevista ?? fin }))
      .filter((p) => p.fechaSalida <= fin && p.fechaFinEfectiva >= desde);

    res.json({ desde, hasta, ordenes: ordenesSemana, prestamos: prestamosSemana });
  } catch (err) {
    next(err);
  }
});

// ---------- Citas (agenda) ----------
router.get("/citas/contactos-previos", async (req, res, next) => {
  try {
    const matricula = typeof req.query.matricula === "string" ? normalizarMatricula(req.query.matricula) : "";
    if (!/^[A-Z0-9]{6,12}$/.test(matricula)) return res.status(400).json({ error: "Introduce una matrícula completa" });
    const citas = await Cita.find({ ambito: "taller", matricula, cliente: null, estado: { $ne: "cancelada" }, clienteNombre: /\S/ })
      .select("clienteNombre telefono").sort({ createdAt: -1, _id: -1 }).limit(50).lean();
    const contactos = new Map();
    for (const cita of citas) {
      const nombre = cita.clienteNombre.trim();
      const telefono = (cita.telefono || "").trim();
      const clave = nombre.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase().replace(/\s+/g, " ");
      const opciones = contactos.get(clave) ?? new Map();
      const numero = telefono.replace(/\D/g, "");
      if (!opciones.has(numero)) opciones.set(numero, { _id: cita._id, nombre, telefono });
      contactos.set(clave, opciones);
    }
    res.json([...contactos.values()].flatMap((opciones) => {
      if (opciones.size > 1) opciones.delete("");
      return [...opciones.values()];
    }));
  } catch (error) {
    next(error);
  }
});

router.get("/citas", async (req, res, next) => {
  try {
    const filtro = { ambito: "taller", ...(req.query.archivadas === "1" || req.query.matricula ? {} : { archivado: { $ne: true } }) };
    const desde = req.query.desde ? diaLocal(req.query.desde) : null;
    const hasta = req.query.hasta ? diaLocal(req.query.hasta) : null;
    if (desde || hasta) {
      filtro.fecha = {};
      if (desde) filtro.fecha.$gte = desde;
      if (hasta) filtro.fecha.$lte = finDia(hasta);
    }
    if (req.query.matricula) {
      filtro.matricula = normalizarMatricula(req.query.matricula);
    }
    const lista = await Cita.find(filtro).sort({ fecha: 1, hora: 1 }).limit(500).lean();

    // Datos del vehículo (marca/modelo) para mostrar en agendas y listados.
    const vehiculoIds = [...new Set(lista.map((c) => c.vehiculo).filter(Boolean))];
    const matriculas = [...new Set(lista.map((c) => c.matricula).filter(Boolean))];
    const [vehiculosPorId, vehiculosPorMatricula] = await Promise.all([
      vehiculoIds.length
        ? Vehiculo.find({ _id: { $in: vehiculoIds } }).select("marca modelo matricula").lean().then((vs) =>
            Object.fromEntries(vs.map((v) => [String(v._id), v]))
          )
        : {},
      matriculas.length
        ? Vehiculo.find({ matricula: { $in: matriculas } }).select("marca modelo matricula").lean().then((vs) => {
            const mapa = {};
            for (const v of vs) mapa[v.matricula] = v;
            return mapa;
          })
        : {},
    ]);
    function datosVehiculo(c) {
      const v = (c.vehiculo ? vehiculosPorId[String(c.vehiculo)] : null) ?? vehiculosPorMatricula[c.matricula] ?? {};
      return { vehiculoMarca: v.marca || "", vehiculoModelo: v.modelo || "" };
    }

    // Contexto extra para la vista principal: valoraciones del vehículo y
    // préstamo de cortesía activo vinculado a la cita o al cliente.
    const valoraciones = matriculas.length
      ? await Valoracion.find({ matricula: { $in: matriculas } }).select("numero matricula compania estado total").lean()
      : [];
    const valPorMatricula = {};
    for (const v of valoraciones) (valPorMatricula[v.matricula] ??= []).push(v);

    const citaIds = lista.map((c) => c._id);
    const nombres = [...new Set(lista.map((c) => c.clienteNombre).filter(Boolean))];
    const prestamos = await PrestamoCortesia.find({
      estado: "activo",
      $or: [{ cita: { $in: citaIds } }, ...(nombres.length ? [{ clienteNombre: { $in: nombres } }] : [])],
    }).lean();
    const prestamoPorCita = {};
    const prestamoPorCliente = {};
    for (const p of prestamos) {
      if (p.cita) prestamoPorCita[String(p.cita)] = p;
      if (!prestamoPorCliente[p.clienteNombre] || (p.cita && citaIds.some((id) => String(id) === String(p.cita)))) {
        prestamoPorCliente[p.clienteNombre] = p;
      }
    }

    res.json(lista.map((c) => ({
      ...c,
      ...datosVehiculo(c),
      valoraciones: c.matricula ? (valPorMatricula[c.matricula] ?? []) : [],
      prestamoCortesia: prestamoPorCita[String(c._id)] ?? (c.clienteNombre ? prestamoPorCliente[c.clienteNombre] : undefined) ?? null,
    })));
  } catch (err) {
    next(err);
  }
});

// Reparaciones a realizar de la hoja de entrada: texto libre por celda.
const saneaLineasCita = (ls) =>
  (Array.isArray(ls) ? ls : [])
    .map((l) => ({
      descripcion: String(l?.descripcion ?? "").trim(),
      manoObra: String(l?.manoObra ?? "").trim(),
      materiales: String(l?.materiales ?? "").trim(),
    }))
    .filter((l) => l.descripcion || l.manoObra || l.materiales)
    .slice(0, 30);

router.post("/citas", async (req, res, next) => {
  try {
    const { fecha, hora } = req.body;
    if (!fecha || !hora) return res.status(400).json({ error: "Fecha y hora son obligatorias" });
    const dia = diaLocal(fecha);
    if (!dia) return res.status(400).json({ error: "Fecha no válida" });

    let vehiculoId;
    if (req.body.matricula) {
      const mat = normalizarMatricula(req.body.matricula);
      let v = await Vehiculo.findOne({ matricula: mat }).lean();
      // Alta exprés: si no existe y traemos marca/modelo, se da de alta ya.
      if (!v && (req.body.marca || req.body.modelo)) {
        v = await Vehiculo.create({
          matricula: mat,
          marca: req.body.marca || undefined,
          modelo: req.body.modelo || undefined,
          cliente: req.body.cliente || undefined,
          clienteNombre: req.body.clienteNombre || undefined,
        });
      }
      // Reasignar el vehículo a otro cliente si se marca la casilla.
      if (v && req.body.reasignarCliente && req.body.cliente) {
        v = await Vehiculo.findByIdAndUpdate(
          v._id,
          { cliente: req.body.cliente, clienteNombre: req.body.clienteNombre || undefined },
          { omitUndefined: true, new: true }
        ).lean();
      }
      if (v) vehiculoId = v._id;
    }

    // Compañía escrita a mano (sin ficha): alta automática, igual que en
    // las valoraciones.
    let aseguradoraId = req.body.aseguradora || undefined;
    let aseguradoraNombre = req.body.aseguradoraNombre || undefined;
    if (!aseguradoraId && aseguradoraNombre) {
      const a = await aseguradoraPorNombre(aseguradoraNombre);
      if (a) { aseguradoraId = a._id; aseguradoraNombre = a.nombre; }
    }

    const cita = await Cita.create({
      ambito: "taller",
      fecha: dia,
      hora,
      duracion: req.body.duracion || 60,
      cliente: req.body.cliente || undefined,
      clienteNombre: req.body.clienteNombre || undefined,
      nif: req.body.nif || undefined,
      telefono: req.body.telefono || undefined,
      whatsappAutorizado: req.body.whatsappAutorizado === true,
      whatsappAutorizadoAt: req.body.whatsappAutorizado === true ? new Date() : undefined,
      vehiculo: vehiculoId,
      matricula: normalizarMatricula(req.body.matricula) || undefined,
      motivo: req.body.motivo || undefined,
      lineas: saneaLineasCita(req.body.lineas),
      tipo: req.body.tipo === "peritaje" ? "peritaje" : "normal",
      numeroSiniestro: req.body.numeroSiniestro || undefined,
      franquicia: Number(req.body.franquicia) > 0 ? Number(req.body.franquicia) : undefined,
      entregaPrevista: req.body.entregaPrevista ? new Date(req.body.entregaPrevista) : undefined,
      presupuesto: Boolean(req.body.presupuesto),
      aseguradora: aseguradoraId,
      aseguradoraNombre,
      cortesia: Boolean(req.body.cortesia),
      cortesiaVehiculo: req.body.cortesia ? (req.body.cortesiaVehiculo || undefined) : undefined,
      cortesiaMatricula: req.body.cortesia ? (normalizarMatricula(req.body.cortesiaMatricula) || undefined) : undefined,
      notas: req.body.notas || undefined,
    });
    await sincronizarWhatsAppCita({ ambito: "taller", documento: cita, usuario: req.usuario })
      .catch((error) => console.error("WhatsApp cita taller:", error.message));
    res.status(201).json(cita);
  } catch (err) {
    next(err);
  }
});

router.put("/citas/:id", async (req, res, next) => {
  try {
    const { fecha, hora, duracion, clienteNombre, telefono, matricula, motivo, presupuesto, estado, notas, whatsappAutorizado } = req.body;
    if (estado !== undefined && !ESTADOS_CITA.includes(estado)) {
      return res.status(400).json({ error: `Estado no válido. Válidos: ${ESTADOS_CITA.join(", ")}` });
    }
    const anterior = await Cita.findOne({ _id: req.params.id, ambito: "taller" }).lean();
    if (!anterior) return res.status(404).json({ error: "Cita no encontrada" });
    const cambios = { hora, duracion, clienteNombre, telefono, motivo, estado, notas };
    if (req.body.lineas !== undefined) cambios.lineas = saneaLineasCita(req.body.lineas);
    if (req.body.tipo !== undefined) {
      cambios.tipo = req.body.tipo === "peritaje" ? "peritaje" : "normal";
    }
    if (req.body.numeroSiniestro !== undefined) {
      cambios.numeroSiniestro = req.body.numeroSiniestro || null;
    }
    if (req.body.franquicia !== undefined) {
      cambios.franquicia = Math.max(0, Number(req.body.franquicia) || 0);
    }
    if (req.body.entregaPrevista !== undefined) {
      cambios.entregaPrevista = req.body.entregaPrevista ? new Date(req.body.entregaPrevista) : null;
    }
    if (req.body.cliente !== undefined) cambios.cliente = req.body.cliente || null;
    if (req.body.nif !== undefined) cambios.nif = req.body.nif;
    else if (cambios.cliente !== undefined && String(cambios.cliente ?? "") !== String(anterior.cliente ?? "")) cambios.nif = null;
    if (req.body.aseguradora !== undefined || req.body.aseguradoraNombre !== undefined) {
      if (req.body.aseguradora) {
        cambios.aseguradora = req.body.aseguradora;
        cambios.aseguradoraNombre = req.body.aseguradoraNombre || undefined;
      } else if (req.body.aseguradoraNombre) {
        // Compañía escrita a mano (sin ficha): alta automática.
        const a = await aseguradoraPorNombre(req.body.aseguradoraNombre);
        if (a) { cambios.aseguradora = a._id; cambios.aseguradoraNombre = a.nombre; }
      } else {
        cambios.aseguradora = null;
        cambios.aseguradoraNombre = null;
      }
    }
    if (req.body.cortesia !== undefined) {
      cambios.cortesia = Boolean(req.body.cortesia);
      cambios.cortesiaVehiculo = cambios.cortesia ? (req.body.cortesiaVehiculo || null) : null;
      cambios.cortesiaMatricula = cambios.cortesia ? (normalizarMatricula(req.body.cortesiaMatricula) || undefined) : null;
    }
    if (whatsappAutorizado !== undefined) {
      cambios.whatsappAutorizado = whatsappAutorizado === true;
      cambios.whatsappAutorizadoAt = whatsappAutorizado === true ? new Date() : null;
    }
    if (presupuesto !== undefined) cambios.presupuesto = Boolean(presupuesto);
    if (fecha) {
      const dia = diaLocal(fecha);
      if (!dia) return res.status(400).json({ error: "Fecha no válida" });
      cambios.fecha = dia;
    }
    if (matricula !== undefined) {
      cambios.matricula = normalizarMatricula(matricula) || undefined;
      if (cambios.matricula) {
        let v = await Vehiculo.findOne({ matricula: cambios.matricula }).lean();
        // Alta exprés también al EDITAR una cita: si se guardó sin vehículo
        // y al reabrirla se marca "Vehículo nuevo" con marca/modelo, se da
        // de alta igual que al crearla (antes solo funcionaba en el alta).
        if (!v && (req.body.marca || req.body.modelo)) {
          v = await Vehiculo.create({
            matricula: cambios.matricula,
            marca: req.body.marca || undefined,
            modelo: req.body.modelo || undefined,
            cliente: req.body.cliente || undefined,
            clienteNombre: req.body.clienteNombre || undefined,
          });
        }
        // Reasignar el vehículo si el usuario lo ha marcado.
        if (v && req.body.reasignarCliente && req.body.cliente) {
          await Vehiculo.findByIdAndUpdate(
            v._id,
            { cliente: req.body.cliente, clienteNombre: req.body.clienteNombre || undefined },
            { omitUndefined: true }
          );
          v = await Vehiculo.findById(v._id).lean();
        }
        cambios.vehiculo = v?._id;
      } else {
        cambios.vehiculo = undefined;
      }
    }
    const cita = await Cita.findOneAndUpdate({ _id: req.params.id, ambito: "taller" }, cambios, { new: true, omitUndefined: true });
    if (!cita) return res.status(404).json({ error: "Cita no encontrada" });
    await sincronizarWhatsAppCita({ ambito: "taller", documento: cita, anterior, usuario: req.usuario })
      .catch((error) => console.error("WhatsApp cita taller:", error.message));
    res.json(cita);
  } catch (err) {
    next(err);
  }
});

router.delete("/citas/:id", async (req, res, next) => {
  try {
    const cita = await archivarEntidad(Cita, { _id: req.params.id, ambito: "taller" }, req.body?.motivo || "Cita archivada desde la agenda");
    if (!cita) return res.status(404).json({ error: "Cita no encontrada" });
    const cancelada = cita.toObject();
    cancelada.estado = "cancelada";
    await sincronizarWhatsAppCita({ ambito: "taller", documento: cancelada, anterior: cita, usuario: req.usuario })
      .catch((error) => console.error("WhatsApp cita taller:", error.message));
    res.json({ ok: true, archivado: true });
  } catch (err) {
    next(err);
  }
});

// Adjunta documentos a la cita (la peritación de la compañía en PDF o
// fotos de los daños). Máximo 4 archivos de 15 MB por subida.
const subidaAdjuntosCita = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 4 },
});
router.post(
  "/citas/:id/adjuntos",
  [subidaAdjuntosCita.array("archivos", 4), contextoTrasSubida],
  async (req, res, next) => {
    try {
      const cita = await Cita.findOne({ _id: req.params.id, ambito: "taller" });
      if (!cita) return res.status(404).json({ error: "Cita no encontrada" });
      if (!req.files?.length) return res.status(400).json({ error: "No llegó ningún archivo" });
      const slug = slugActual();
      const nuevos = [];
      for (const f of req.files) {
        const esPdf = f.mimetype === "application/pdf";
        if (!esPdf && !f.mimetype.startsWith("image/")) continue;
        const ext = esPdf
          ? ".pdf"
          : f.mimetype === "image/png"
            ? ".png"
            : f.mimetype === "image/webp"
              ? ".webp"
              : ".jpg";
        const archivo = `cita-${cita._id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`;
        const remoto = `uploads/${slug}/taller/peritaciones/${archivo}`;
        await guardarArchivo(remoto, f.buffer, f.mimetype);
        nuevos.push({ url: urlPublica(remoto), nombre: f.originalname || archivo });
      }
      if (!nuevos.length) {
        return res.status(400).json({ error: "Solo se admiten archivos PDF o imágenes" });
      }
      cita.adjuntos = [...(cita.adjuntos ?? []), ...nuevos];
      await cita.save();
      res.status(201).json(cita.adjuntos);
    } catch (err) {
      next(err);
    }
  }
);

// Quita un adjunto de la cita (body: { url }) y borra el archivo guardado.
router.delete("/citas/:id/adjuntos", async (req, res, next) => {
  try {
    const { url } = req.body;
    const cita = await Cita.findOne({ _id: req.params.id, ambito: "taller" });
    if (!cita) return res.status(404).json({ error: "Cita no encontrada" });
    const antes = (cita.adjuntos ?? []).length;
    cita.adjuntos = (cita.adjuntos ?? []).filter((a) => a.url !== url);
    if (cita.adjuntos.length === antes) return res.status(404).json({ error: "Adjunto no encontrado" });
    await cita.save();
    await borrarSubida(url).catch(() => {});
    res.json(cita.adjuntos);
  } catch (err) {
    next(err);
  }
});

// ---------- Vehículos de cortesía (préstamos) ----------
router.get("/cortesia", async (req, res, next) => {
  try {
    const lista = await PrestamoCortesia.find(req.query.archivados === "1" ? {} : { archivado: { $ne: true } })
      .populate("vehiculo", "marca modelo")
      .populate("orden", "matricula vehiculo cliente clienteNombre telefono")
      .populate("cita", "cliente")
      .sort({ estado: 1, fechaPrevista: 1 })
      .limit(300)
      .lean();
    const hoy = diaLocal();
    res.json(lista.map((p) => ({
      ...p,
      cliente: p.cliente ?? p.orden?.cliente ?? p.cita?.cliente ?? null,
      identidadSinConfirmar: !(p.cliente ?? p.orden?.cliente ?? p.cita?.cliente),
      vencido: p.estado === "activo" && new Date(p.fechaPrevista) < hoy,
    })));
  } catch (err) {
    next(err);
  }
});

router.post("/cortesia", async (req, res, next) => {
  try {
    const { vehiculoId, clienteNombre, fechaPrevista } = req.body;
    if (!vehiculoId) return res.status(400).json({ error: "Elige el vehículo de cortesía" });
    if (!clienteNombre) return res.status(400).json({ error: "El nombre del cliente es obligatorio" });
    const prevista = diaLocal(fechaPrevista);
    if (!prevista) return res.status(400).json({ error: "La fecha prevista de devolución es obligatoria" });

    const vehiculo = await Vehiculo.findById(vehiculoId).lean();
    if (!vehiculo) return res.status(404).json({ error: "Vehículo no encontrado" });
    if (vehiculo.tipo !== "cortesia") {
      return res.status(400).json({ error: `${vehiculo.matricula} no es un vehículo de cortesía` });
    }
    const enUso = await PrestamoCortesia.countDocuments({ vehiculo: vehiculoId, estado: "activo" });
    if (enUso > 0) {
      return res.status(409).json({ error: `${vehiculo.matricula} ya está prestado` });
    }

    const orden = req.body.ordenId ? await OrdenTrabajo.findById(req.body.ordenId).lean() : null;
    const vehiculoReparacionMatricula =
      req.body.vehiculoReparacionMatricula
        ? normalizarMatricula(req.body.vehiculoReparacionMatricula)
        : orden?.matricula
          ? normalizarMatricula(orden.matricula)
          : undefined;
    const vehiculoReparacionMarcaModelo =
      req.body.vehiculoReparacionMarcaModelo
      ?? (orden?.vehiculo
          ? [orden.vehiculo.marca, orden.vehiculo.modelo].filter(Boolean).join(" ")
          : undefined)
      ?? undefined;

    const citaOrigen = req.body.citaId ? await Cita.findById(req.body.citaId).lean() : null;
    if ((req.body.ordenId && !orden) || (req.body.citaId && !citaOrigen)) return res.status(400).json({ error: "La orden o cita seleccionada no existe en esta empresa." });
    const clienteId = req.body.cliente ?? orden?.cliente ?? citaOrigen?.cliente;
    if ((orden?.cliente && clienteId && String(orden.cliente) !== String(clienteId)) || (citaOrigen?.cliente && clienteId && String(citaOrigen.cliente) !== String(clienteId))) return res.status(409).json({ error: "La ficha de cliente no coincide con la orden o cita de origen. Revisa los vínculos antes de guardar el préstamo." });
    if (clienteId && !(await Cliente.exists({ _id: clienteId, archivado: { $ne: true } }))) return res.status(400).json({ error: "El cliente no existe o está archivado en esta empresa." });
    const prestamo = await PrestamoCortesia.create({
      cliente: clienteId || undefined,
      vehiculo: vehiculoId,
      matricula: vehiculo.matricula,
      clienteNombre,
      clienteNIF: req.body.clienteNIF?.trim() || undefined,
      clienteDireccion: req.body.clienteDireccion?.trim() || undefined,
      clienteFechaNacimiento: req.body.clienteFechaNacimiento || undefined,
      clienteLugarNacimiento: req.body.clienteLugarNacimiento?.trim() || undefined,
      telefono: req.body.telefono || undefined,
      telefonoTrabajo: req.body.telefonoTrabajo || undefined,
      permisoConducirNumero: req.body.permisoConducirNumero?.trim() || undefined,
      permisoConducirExpedicion: req.body.permisoConducirExpedicion || undefined,
      permisoConducirLugar: req.body.permisoConducirLugar?.trim() || undefined,
      otroConductor: req.body.otroConductor?.trim() || undefined,
      orden: req.body.ordenId || undefined,
      numeroOrden: req.body.numeroOrden || orden?.numero || undefined,
      cita: req.body.citaId || undefined,
      vehiculoReparacionMatricula,
      vehiculoReparacionMarcaModelo,
      vehiculoReparacionVIN: req.body.vehiculoReparacionVIN?.trim() || undefined,
      fechaPrevista: prevista,
      kmSalida: req.body.kmSalida ? Number(req.body.kmSalida) : undefined,
      combustibleSalida: req.body.combustibleSalida != null ? Number(req.body.combustibleSalida) : undefined,
      vinCortesia: req.body.vinCortesia?.trim() || undefined,
      aseguradora: req.body.aseguradora?.trim() || undefined,
      numeroContratoSeguro: req.body.numeroContratoSeguro?.trim() || undefined,
      franquiciaTerceros: req.body.franquiciaTerceros ? Number(req.body.franquiciaTerceros) : undefined,
      franquiciaVehiculo: req.body.franquiciaVehiculo ? Number(req.body.franquiciaVehiculo) : undefined,
      franquiciaRobo: req.body.franquiciaRobo ? Number(req.body.franquiciaRobo) : undefined,
      rescateFranquicia: req.body.rescateFranquicia ?? undefined,
      transferenciaSeguro: req.body.transferenciaSeguro ?? undefined,
      rescatePorDia: req.body.rescatePorDia ? Number(req.body.rescatePorDia) : undefined,
      participacionForfaitDiaria: req.body.participacionForfaitDiaria ? Number(req.body.participacionForfaitDiaria) : undefined,
      kmMaximoDia: req.body.kmMaximoDia ? Number(req.body.kmMaximoDia) : undefined,
      kmMaximoTotal: req.body.kmMaximoTotal ? Number(req.body.kmMaximoTotal) : undefined,
      importeExcesoKm: req.body.importeExcesoKm ? Number(req.body.importeExcesoKm) : undefined,
      notas: req.body.notas || undefined,
    });
    // Si nace de una cita, la cita queda marcada con el coche prestado.
    if (req.body.citaId) {
      await Cita.findOneAndUpdate(
        { _id: req.body.citaId, ambito: "taller" },
        { cortesia: true, cortesiaVehiculo: vehiculoId, cortesiaMatricula: vehiculo.matricula }
      ).catch(() => {});
    }
    res.status(201).json(prestamo);
  } catch (err) {
    next(err);
  }
});

const fechaValidaCortesia = (valor) => {
  if (typeof valor !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(valor)) return null;
  const fecha = new Date(valor);
  return Number.isFinite(fecha.getTime()) && fecha.toISOString() === valor ? fecha : null;
};

const rutaContratoFirmado = (prestamo, id) => `contratos-cortesia/${slugActual()}/${prestamo}/${id}.pdf`;

router.get("/cortesia/:id/contrato-firmado", async (req, res, next) => {
  try {
    const prestamo = await PrestamoCortesia.findById(req.params.id).select("contratoFirmado").lean();
    if (!prestamo?.contratoFirmado?.id) return res.status(404).json({ error: "No hay un contrato firmado adjunto" });
    const pdf = await leerArchivo(rutaContratoFirmado(prestamo._id, prestamo.contratoFirmado.id));
    res.set("Cache-Control", "private, no-store");
    res.attachment("contrato-cortesia-firmado.pdf").send(pdf);
  } catch (error) {
    next(error);
  }
});

router.post("/cortesia/:id/contrato-firmado", [subidaPdf.single("archivo"), contextoTrasSubida], async (req, res, next) => {
  try {
    const archivo = req.file;
    if (!archivo || archivo.mimetype !== "application/pdf" || archivo.buffer.subarray(0, 5).toString() !== "%PDF-" || !archivo.buffer.subarray(-1024).includes(Buffer.from("%%EOF"))) {
      return res.status(400).json({ error: "Selecciona un archivo PDF válido" });
    }
    const prestamo = await PrestamoCortesia.findById(req.params.id).select("contratoFirmado").lean();
    if (!prestamo) return res.status(404).json({ error: "Préstamo no encontrado" });
    if (prestamo.contratoFirmado?.id) return res.status(409).json({ error: "El préstamo ya tiene un contrato firmado" });
    const contratoFirmado = { id: randomUUID(), nombre: archivo.originalname.slice(0, 180), fecha: new Date() };
    const ruta = rutaContratoFirmado(prestamo._id, contratoFirmado.id);
    await guardarArchivo(ruta, archivo.buffer, "application/pdf");
    let actualizado;
    try {
      actualizado = await PrestamoCortesia.findOneAndUpdate(
        { _id: prestamo._id, "contratoFirmado.id": { $exists: false } },
        { $set: { contratoFirmado } },
        { new: true, timestamps: false },
      );
    } catch (error) {
      await borrarArchivo(ruta).catch(() => {});
      throw error;
    }
    if (!actualizado) {
      await borrarArchivo(ruta);
      return res.status(409).json({ error: "El préstamo cambió mientras adjuntabas el PDF. Recarga antes de reintentar." });
    }
    res.status(201).json(contratoFirmado);
  } catch (error) {
    if (error.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: "El PDF no puede superar 15 MB" });
    next(error);
  }
});

router.put("/cortesia/:id", async (req, res, next) => {
  try {
    const {
      clienteNombre, clienteNIF, clienteDireccion, clienteFechaNacimiento, clienteLugarNacimiento,
      telefono, telefonoTrabajo,
      permisoConducirNumero, permisoConducirExpedicion, permisoConducirLugar, otroConductor,
      fechaPrevista, notas,
      vehiculoReparacionMatricula, vehiculoReparacionMarcaModelo, vehiculoReparacionVIN,
      kmSalida, combustibleSalida, kmMaximoDia, kmMaximoTotal, importeExcesoKm,
      vinCortesia, aseguradora, numeroContratoSeguro,
      franquiciaTerceros, franquiciaVehiculo, franquiciaRobo,
      rescateFranquicia, transferenciaSeguro, rescatePorDia, participacionForfaitDiaria,
    } = req.body;
    const cambios = {
      clienteNombre, clienteNIF, clienteDireccion, clienteLugarNacimiento,
      telefono, telefonoTrabajo,
      permisoConducirNumero, permisoConducirLugar, otroConductor,
      notas, vehiculoReparacionMarcaModelo, aseguradora, numeroContratoSeguro,
    };
    if (clienteFechaNacimiento !== undefined) cambios.clienteFechaNacimiento = clienteFechaNacimiento || null;
    if (permisoConducirExpedicion !== undefined) cambios.permisoConducirExpedicion = permisoConducirExpedicion || null;
    if (vehiculoReparacionMatricula !== undefined) {
      cambios.vehiculoReparacionMatricula = vehiculoReparacionMatricula
        ? normalizarMatricula(vehiculoReparacionMatricula)
        : null;
    }
    if (vehiculoReparacionVIN !== undefined) cambios.vehiculoReparacionVIN = vehiculoReparacionVIN || null;
    if (vinCortesia !== undefined) cambios.vinCortesia = vinCortesia || null;
    if (kmSalida !== undefined) cambios.kmSalida = kmSalida === "" ? null : Number(kmSalida);
    if (combustibleSalida !== undefined) cambios.combustibleSalida = combustibleSalida === "" ? null : Number(combustibleSalida);
    if (kmMaximoDia !== undefined) cambios.kmMaximoDia = kmMaximoDia === "" ? null : Number(kmMaximoDia);
    if (kmMaximoTotal !== undefined) cambios.kmMaximoTotal = kmMaximoTotal === "" ? null : Number(kmMaximoTotal);
    if (importeExcesoKm !== undefined) cambios.importeExcesoKm = importeExcesoKm === "" ? null : Number(importeExcesoKm);
    if (franquiciaTerceros !== undefined) cambios.franquiciaTerceros = franquiciaTerceros === "" ? null : Number(franquiciaTerceros);
    if (franquiciaVehiculo !== undefined) cambios.franquiciaVehiculo = franquiciaVehiculo === "" ? null : Number(franquiciaVehiculo);
    if (franquiciaRobo !== undefined) cambios.franquiciaRobo = franquiciaRobo === "" ? null : Number(franquiciaRobo);
    if (rescateFranquicia !== undefined) cambios.rescateFranquicia = Boolean(rescateFranquicia);
    if (transferenciaSeguro !== undefined) cambios.transferenciaSeguro = Boolean(transferenciaSeguro);
    if (rescatePorDia !== undefined) cambios.rescatePorDia = rescatePorDia === "" ? null : Number(rescatePorDia);
    if (participacionForfaitDiaria !== undefined) cambios.participacionForfaitDiaria = participacionForfaitDiaria === "" ? null : Number(participacionForfaitDiaria);
    const actual = await PrestamoCortesia.findById(req.params.id).lean();
    if (!actual) return res.status(404).json({ error: "Préstamo no encontrado" });
    const { fechaSalida, fechaDevolucion, versionFechas } = req.body;
    if (fechaSalida !== undefined || fechaPrevista !== undefined || fechaDevolucion !== undefined) {
      if (versionFechas !== undefined && versionFechas !== actual.updatedAt?.toISOString()) {
        return res.status(409).json({ error: "El préstamo ha cambiado. Cierra y vuelve a abrir antes de corregir las fechas." });
      }
      if (fechaSalida !== undefined) cambios.fechaSalida = fechaValidaCortesia(fechaSalida);
      if (fechaPrevista !== undefined) {
        cambios.fechaPrevista = typeof fechaPrevista === "string" && /^\d{4}-\d{2}-\d{2}$/.test(fechaPrevista) && fechaValidaCortesia(fechaPrevista + "T00:00:00.000Z")
          ? diaLocal(fechaPrevista) : null;
      }
      if (fechaDevolucion !== undefined) {
        if (actual.estado !== "devuelto") return res.status(400).json({ error: "Registra la devolución antes de corregir su fecha real" });
        cambios.fechaDevolucion = fechaValidaCortesia(fechaDevolucion);
      }
      if (["fechaSalida", "fechaPrevista", "fechaDevolucion"].some(campo => cambios[campo] === null)) {
        return res.status(400).json({ error: "Indica fechas válidas" });
      }
      const salida = cambios.fechaSalida ?? actual.fechaSalida;
      const prevista = cambios.fechaPrevista ?? actual.fechaPrevista;
      const devolucion = cambios.fechaDevolucion ?? actual.fechaDevolucion;
      if ((prevista && salida && new Date(prevista).setHours(0, 0, 0, 0) < new Date(salida).setHours(0, 0, 0, 0)) || (devolucion && devolucion < salida)) {
        return res.status(400).json({ error: "La devolución no puede ser anterior a la salida" });
      }
    }
    const prestamo = await PrestamoCortesia.findOneAndUpdate({ _id: actual._id, updatedAt: actual.updatedAt }, cambios, { new: true, runValidators: true });
    if (!prestamo) return res.status(409).json({ error: "El préstamo ha cambiado. Cierra y vuelve a abrir antes de guardar." });
    res.json(prestamo);
  } catch (err) {
    next(err);
  }
});

// Registrar la devolución del vehículo de cortesía.
router.post("/cortesia/:id/devolver", async (req, res, next) => {
  try {
    const prestamo = await PrestamoCortesia.findById(req.params.id);
    if (!prestamo) return res.status(404).json({ error: "Préstamo no encontrado" });
    if (prestamo.estado !== "activo") return res.status(400).json({ error: "Este préstamo ya está devuelto" });

    prestamo.estado = "devuelto";
    prestamo.fechaDevolucion = new Date();
    if (req.body.kmEntrada != null && req.body.kmEntrada !== "") {
      prestamo.kmEntrada = Number(req.body.kmEntrada);
      // Actualiza también los km del vehículo de cortesía.
      await Vehiculo.findByIdAndUpdate(prestamo.vehiculo, { km: prestamo.kmEntrada });
    }
    if (req.body.notas) prestamo.notas = req.body.notas;
    await prestamo.save();
    res.json(prestamo);
  } catch (err) {
    next(err);
  }
});

router.delete("/cortesia/:id", async (req, res, next) => {
  try {
    const actual = await PrestamoCortesia.findById(req.params.id).lean();
    if (!actual) return res.status(404).json({ error: "Préstamo no encontrado" });
    if (actual.estado === "activo") return res.status(409).json({ error: "Registra la devolución antes de archivar el préstamo. Se conserva el contrato y su histórico." });
    const prestamo = await archivarEntidad(PrestamoCortesia, { _id: actual._id, estado: "devuelto" }, "Archivo solicitado desde el listado de cortesías");
    if (!prestamo) return res.status(409).json({ error: "El préstamo ha cambiado. Recarga antes de archivarlo." });
    res.json({ ok: true, archivado: true });
  } catch (err) {
    next(err);
  }
});

// Resumen para el panel del taller.
router.get("/panel", async (req, res, next) => {
  try {
    const hoy = diaLocal();
    const [vehiculos, abiertas, porEstado, ultimas, citasHoy, cortesiaActivos, cortesiaVencidos] = await Promise.all([
      Vehiculo.countDocuments(),
      OrdenTrabajo.countDocuments({ estado: { $in: ["recepcion", "en_curso"] } }),
      OrdenTrabajo.aggregate([{ $group: { _id: "$estado", n: { $sum: 1 } } }]),
      OrdenTrabajo.find().sort({ createdAt: -1 }).limit(6).lean(),
      Cita.find({ ambito: "taller", fecha: { $gte: hoy, $lte: finDia(hoy) }, estado: { $ne: "cancelada" } }).sort({ hora: 1 }).lean(),
      PrestamoCortesia.countDocuments({ estado: "activo" }),
      PrestamoCortesia.countDocuments({ estado: "activo", fechaPrevista: { $lt: hoy } }),
    ]);
    const estados = Object.fromEntries(porEstado.map((e) => [e._id, e.n]));
    res.json({
      vehiculos,
      ordenesAbiertas: abiertas,
      estados: {
        recepcion: estados.recepcion ?? 0,
        en_curso: estados.en_curso ?? 0,
        finalizado: estados.finalizado ?? 0,
        entregado: estados.entregado ?? 0,
      },
      ultimas,
      citasHoy,
      cortesia: { activos: cortesiaActivos, vencidos: cortesiaVencidos },
    });
  } catch (err) {
    next(err);
  }
});

// ---------- Valoraciones / peritajes ----------
router.get("/valoraciones", async (req, res, next) => {
  try {
    const filtro = req.query.archivadas === "1" || req.query.matricula ? {} : { archivado: { $ne: true } };
    if (req.query.matricula) filtro.matricula = normalizarMatricula(req.query.matricula);
    const lista = await Valoracion.find(filtro)
      .populate("aseguradora", "nombre")
      .sort({ createdAt: -1 })
      .limit(300);
    res.json(lista);
  } catch (err) {
    next(err);
  }
});

// Importa una valoración de siniestro (Audatex, GT Estimate…) con OCR:
// Gemini lee el PDF/imagen y devuelve vehículo, siniestro y secciones con
// operaciones e importes para precargar el formulario.
router.post(
  "/valoraciones/importar-pdf",
  [subidaPdf.single("archivo"), contextoTrasSubida],
  async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: "Sube el PDF o la foto de la valoración" });
      const datos = await extraerValoracion(req.file);
      res.json(datos);
    } catch (err) {
      console.error("[taller] OCR de valoración fallido:", err.message);
      res.status(502).json({ error: `No se pudo leer la valoración: ${err.message}` });
    }
  }
);

// Alta automática desde el PDF de la compañía: lee el documento con OCR y
// crea la valoración con todos sus campos (vehículo, aseguradora, siniestro,
// fechas y partidas).
router.post(
  "/valoraciones/importar",
  [subidaPdf.single("archivo"), contextoTrasSubida],
  async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: "Sube el PDF o la foto de la valoración" });
      const datos = await extraerValoracion(req.file);
      const mat = normalizarMatricula(datos.matricula ?? "");
      if (!mat) {
        return res.status(422).json({ error: "No se ha podido leer la matrícula en el documento" });
      }

      // Contador PER-000001 (mismo pipeline que el alta manual).
      const empresa = await Empresa.findOneAndUpdate(
        {},
        [{ $set: { "contadores.valoracion": { $add: [{ $ifNull: ["$contadores.valoracion", 0] }, 1] } } }],
        { new: true }
      );
      if (!empresa) return res.status(503).json({ error: "No hay empresa configurada" });
      const numero = `PER-${String(empresa.contadores.valoracion).padStart(6, "0")}`;

      // Vehículo: alta exprés con lo leído (marca, modelo, bastidor, km). Si
      // ya existe, se completan los datos que le falten.
      let vehiculo = await Vehiculo.findOne({ matricula: mat });
      const km = Number.isFinite(datos.kilometros) ? Math.round(datos.kilometros) : undefined;
      const bastidor = (datos.bastidor ?? "").trim().toUpperCase() || undefined;
      if (!vehiculo) {
        vehiculo = await Vehiculo.create({
          matricula: mat,
          marca: datos.marca || undefined,
          modelo: datos.modelo || undefined,
          bastidor,
          km,
        });
      } else {
        let tocado = false;
        if (!vehiculo.marca && datos.marca) { vehiculo.marca = datos.marca; tocado = true; }
        if (!vehiculo.modelo && datos.modelo) { vehiculo.modelo = datos.modelo; tocado = true; }
        if (!vehiculo.bastidor && bastidor) { vehiculo.bastidor = bastidor; tocado = true; }
        if (km && vehiculo.km !== km) { vehiculo.km = km; tocado = true; }
        if (tocado) await vehiculo.save();
      }

      // Aseguradora: coincide por nombre normalizado; si no hay ficha, se da
      // de alta con el nombre leído del documento.
      let aseguradora;
      let compania = (datos.compania ?? "").trim() || undefined;
      if (compania) {
        const a = await aseguradoraPorNombre(compania);
        if (a) { aseguradora = a._id; compania = a.nombre; }
      }

      // Secciones/imputaciones del documento aplastadas a partidas con el
      // prefijo del grupo (p.ej. "Chapa aleta dcha: Reparar aleta").
      const lineas = (datos.secciones ?? []).flatMap((s) =>
        (s.operaciones ?? []).map((op) => ({
          descripcion: s.nombre ? `${s.nombre}: ${op.descripcion}` : op.descripcion,
          importe: Number(op.importe) || 0,
        }))
      );

      const valoracion = await Valoracion.create({
        numero,
        vehiculo: vehiculo._id,
        matricula: mat,
        marca: vehiculo.marca || undefined,
        modelo: vehiculo.modelo || undefined,
        bastidor,
        compania,
        aseguradora,
        numeroSiniestro: datos.numeroSiniestro || undefined,
        fechaSiniestro: datos.fechaSiniestro ? new Date(datos.fechaSiniestro) : undefined,
        // El OCR detecta si el documento trae compromiso de reparación.
        estado: datos.compromiso === true ? "con_compromiso" : "sin_compromiso",
        compromiso: datos.compromiso === true,
        observaciones:
          [datos.poliza ? `Póliza ${datos.poliza}` : null, (datos.observaciones ?? "").trim() || null]
            .filter(Boolean)
            .join(" · ") || undefined,
        lineas,
        total: sumarLineasValoracion(lineas),
      });

      const creada = await Valoracion.findById(valoracion._id).populate("aseguradora", "nombre");
      res.status(201).json({ valoracion: creada, ocr: datos._ocr });
    } catch (err) {
      console.error("[taller] importación de valoración fallida:", err.message);
      res.status(502).json({ error: `No se pudo importar la valoración: ${err.message}` });
    }
  }
);

router.post("/valoraciones", async (req, res, next) => {
  try {
    const { matricula } = req.body;
    if (!matricula) return res.status(400).json({ error: "La matrícula es obligatoria" });

    // Contador PER-000001 (pipeline: funciona aunque el campo no exista aún).
    const empresa = await Empresa.findOneAndUpdate(
      {},
      [{ $set: { "contadores.valoracion": { $add: [{ $ifNull: ["$contadores.valoracion", 0] }, 1] } } }],
      { new: true }
    );
    if (!empresa) return res.status(503).json({ error: "No hay empresa configurada" });
    const numero = `PER-${String(empresa.contadores.valoracion).padStart(6, "0")}`;

    const mat = normalizarMatricula(matricula);

    // Alta exprés del vehículo si no existe; si existe, se completan los
    // datos que le falten (marca, modelo, bastidor).
    const bastidorBody = (req.body.bastidor ?? "").trim().toUpperCase() || undefined;
    let vehiculo = await Vehiculo.findOne({ matricula: mat });
    if (!vehiculo) {
      vehiculo = await Vehiculo.create({
        matricula: mat,
        marca: req.body.marca || undefined,
        modelo: req.body.modelo || undefined,
        bastidor: bastidorBody,
      });
    } else {
      let tocado = false;
      if (!vehiculo.marca && req.body.marca) { vehiculo.marca = req.body.marca; tocado = true; }
      if (!vehiculo.modelo && req.body.modelo) { vehiculo.modelo = req.body.modelo; tocado = true; }
      if (!vehiculo.bastidor && bastidorBody) { vehiculo.bastidor = bastidorBody; tocado = true; }
      if (tocado) await vehiculo.save();
    }

    const lineas = limpiarLineasValoracion(req.body.lineas);

    // Aseguradora elegida: su nombre rellena el texto "compañía". Si solo
    // llega el nombre y no hay ficha, se da de alta automáticamente.
    let compania = req.body.compania || undefined;
    let aseguradora = req.body.aseguradora || undefined;
    if (aseguradora) {
      // ID de aseguradora del cuerpo: se valida formato y existencia para
      // no grabar una referencia basura en la valoración.
      if (!mongoose.isValidObjectId(aseguradora)) {
        return res.status(400).json({ error: "La aseguradora indicada no es válida" });
      }
      const a = await Aseguradora.findById(aseguradora).lean();
      if (!a) return res.status(404).json({ error: "Aseguradora no encontrada" });
      compania = a.nombre;
    } else if (compania) {
      const a = await aseguradoraPorNombre(compania);
      if (a) { aseguradora = a._id; compania = a.nombre; }
    }

    const valoracion = await Valoracion.create({
      numero,
      vehiculo: vehiculo?._id,
      matricula: mat,
      marca: vehiculo?.marca || undefined,
      modelo: vehiculo?.modelo || undefined,
      bastidor: vehiculo?.bastidor || undefined,
      compania,
      aseguradora,
      numeroSiniestro: req.body.numeroSiniestro || undefined,
      fechaSiniestro: req.body.fechaSiniestro ? new Date(req.body.fechaSiniestro) : undefined,
      // El estado ya solo es CON/SIN COMPROMISO; el booleano clásico se
      // mantiene sincronizado para consultas e informes.
      estado: ESTADOS_VALORACION.includes(req.body.estado) ? req.body.estado : undefined,
      compromiso: ESTADOS_VALORACION.includes(req.body.estado)
        ? req.body.estado === "con_compromiso"
        : !!req.body.compromiso,
      lineas,
      total: sumarLineasValoracion(lineas),
      observaciones: req.body.observaciones || undefined,
    });
    res.status(201).json(valoracion);
  } catch (err) {
    next(err);
  }
});

router.put("/valoraciones/:id", async (req, res, next) => {
  try {
    const { matricula, compania, numeroSiniestro, fechaSiniestro, estado, observaciones } = req.body;
    if (estado !== undefined && !ESTADOS_VALORACION.includes(estado)) {
      return res.status(400).json({ error: `Estado no válido. Válidos: ${ESTADOS_VALORACION.join(", ")}` });
    }
    const cambios = { compania, numeroSiniestro, estado, observaciones };
    // El booleano clásico de compromiso sigue sincronizado con el estado.
    if (estado) cambios.compromiso = estado === "con_compromiso";
    if (req.body.compromiso !== undefined) cambios.compromiso = !!req.body.compromiso;
    if (req.body.aseguradora !== undefined) {
      if (req.body.aseguradora) {
        const a = await Aseguradora.findById(req.body.aseguradora).lean();
        if (!a) return res.status(404).json({ error: "Aseguradora no encontrada" });
        cambios.aseguradora = req.body.aseguradora;
        cambios.compania = a.nombre;
      } else if (compania) {
        // Nombre escrito a mano sin ficha elegida: alta automática.
        const a = await aseguradoraPorNombre(compania);
        if (a) { cambios.aseguradora = a._id; cambios.compania = a.nombre; }
      } else {
        cambios.aseguradora = null;
      }
    }
    if (matricula !== undefined) {
      cambios.matricula = normalizarMatricula(matricula) || undefined;
      const v = cambios.matricula ? await Vehiculo.findOne({ matricula: cambios.matricula }).lean() : null;
      cambios.vehiculo = v?._id;
    }
    // Datos del vehículo editables desde la valoración: se guardan también en
    // la ficha del vehículo para que queden para las próximas veces.
    const bastidorBody = req.body.bastidor !== undefined ? (req.body.bastidor ?? "").trim().toUpperCase() || undefined : undefined;
    if (req.body.marca !== undefined) cambios.marca = req.body.marca || undefined;
    if (req.body.modelo !== undefined) cambios.modelo = req.body.modelo || undefined;
    if (req.body.bastidor !== undefined) cambios.bastidor = bastidorBody;
    if ((req.body.marca || req.body.modelo || bastidorBody) && cambios.matricula !== null) {
      const matVeh = cambios.matricula ?? (await Valoracion.findById(req.params.id).lean())?.matricula;
      if (matVeh) {
        await Vehiculo.findOneAndUpdate(
          { matricula: matVeh },
          {
            $set: {
              ...(req.body.marca ? { marca: req.body.marca } : {}),
              ...(req.body.modelo ? { modelo: req.body.modelo } : {}),
              ...(bastidorBody ? { bastidor: bastidorBody } : {}),
            },
          }
        );
      }
    }
    if (fechaSiniestro !== undefined) {
      cambios.fechaSiniestro = fechaSiniestro ? new Date(fechaSiniestro) : null;
    }
    if (Array.isArray(req.body.lineas)) {
      cambios.lineas = limpiarLineasValoracion(req.body.lineas);
      cambios.total = sumarLineasValoracion(cambios.lineas);
    }
    const valoracion = await Valoracion.findByIdAndUpdate(req.params.id, cambios, { new: true, omitUndefined: true });
    if (!valoracion) return res.status(404).json({ error: "Valoración no encontrada" });
    res.json(valoracion);
  } catch (err) {
    next(err);
  }
});

// Convierte la valoración en orden de trabajo (una sola vez).
router.post("/valoraciones/:id/crear-orden", async (req, res, next) => {
  try {
    const valoracion = await Valoracion.findById(req.params.id);
    if (!valoracion) return res.status(404).json({ error: "Valoración no encontrada" });
    if (valoracion.orden) {
      return res.status(409).json({ error: `Ya tiene la orden ${valoracion.numeroOrden}` });
    }
    const orden = await crearOrden({
      matricula: valoracion.matricula,
      vehiculo: valoracion.vehiculo,
      trabajos: ["Chapa", "Pintura"],
      motivo: `Siniestro ${valoracion.numeroSiniestro ?? valoracion.numero}` +
        (valoracion.compania ? ` · ${valoracion.compania}` : ""),
      aseguradora: valoracion.aseguradora ?? undefined,
      numeroSiniestro: valoracion.numeroSiniestro ?? undefined,
      facturarA: valoracion.aseguradora ? "aseguradora" : "cliente",
      lineas: lineasDesdeValoracion(valoracion),
    });
    valoracion.orden = orden._id;
    valoracion.numeroOrden = orden.numero;
    await valoracion.save();
    res.status(201).json({ valoracion, orden });
  } catch (err) {
    next(err);
  }
});

router.delete("/valoraciones/:id", async (req, res, next) => {
  try {
    const valoracion = await archivarEntidad(Valoracion, { _id: req.params.id }, req.body?.motivo || "Archivo solicitado desde el listado de valoraciones");
    if (!valoracion) return res.status(404).json({ error: "Valoración no encontrada" });
    res.json({ ok: true, archivado: true, mensaje: "Valoración archivada; se conservan su historial y la orden vinculada" });
  } catch (err) {
    next(err);
  }
});

// ---------- helpers ----------
function diaLocal(texto) {
  const d = texto ? new Date(`${texto}T00:00:00`) : new Date();
  if (Number.isNaN(d.getTime())) return null;
  d.setHours(0, 0, 0, 0);
  return d;
}

function finDia(dia) {
  const fin = new Date(dia);
  fin.setHours(23, 59, 59, 999);
  return fin;
}
function sumarLineasValoracion(lineas) {
  return Math.round(lineas.reduce((s, l) => s + (Number(l.importe) || 0), 0) * 100) / 100;
}

// Busca una aseguradora por nombre normalizado (sin espacios ni signos, así
// "MUTUAMADRILEÑA" casa con "Mutua Madrileña Automovilista"); si no existe,
// la da de alta con ese nombre.
async function aseguradoraPorNombre(nombre) {
  const texto = (nombre ?? "").trim();
  if (!texto) return null;
  const norm = (s) => s.toLowerCase().normalize("NFC").replace(/[^a-z0-9áéíóúñ]/g, "");
  const c = norm(texto);
  const candidatas = await Aseguradora.find().lean();
  const existente = candidatas.find((x) => {
    const n = norm(x.nombre);
    return n.includes(c) || c.includes(n);
  });
  if (existente) return existente;
  return Aseguradora.create({ nombre: texto });
}

const TIPOS_PARTIDA = ["chapa", "pintura", "mecanica", "material", "otro"];

// Normaliza las partidas que llegan del formulario: descripción limpia, tipo
// válido (otro si no cuadra), horas solo si son un número positivo.
function limpiarLineasValoracion(lineas) {
  return (Array.isArray(lineas) ? lineas : [])
    .filter((l) => (l.descripcion ?? "").trim())
    .map((l) => ({
      descripcion: l.descripcion.trim(),
      tipo: TIPOS_PARTIDA.includes(l.tipo) ? l.tipo : "otro",
      horas: Number.isFinite(Number(l.horas)) && Number(l.horas) > 0 ? Number(l.horas) : undefined,
      importe: Number(l.importe) || 0,
    }));
}

// Las líneas de la valoración ({descripcion, importe}) pasan a la orden como
// líneas a facturar. El importe peritado se entiende con IVA incluido (lo
// habitual en las compañías), así que se desglosa al 21 %.
function lineasDesdeValoracion(v) {
  const lineas = (v?.lineas ?? [])
    .filter((l) => (l.descripcion ?? "").trim())
    .map((l) => {
      const importe = Number(l.importe) || 0;
      const desc = l.descripcion.trim();
      // Tipo real de la partida si lo tiene; si no, se deduce del texto.
      const tipo = l.tipo === "material"
        ? "material"
        : TIPOS_PARTIDA.includes(l.tipo) && l.tipo !== "otro"
          ? "mano_obra"
          : /mano de obra/i.test(desc)
            ? "mano_obra"
            : /material/i.test(desc)
              ? "material"
              : undefined;
      return {
        descripcion: l.descripcion,
        cantidad: 1,
        precioUnitario: Math.round((importe / 1.21) * 100) / 100,
        iva: 21,
        tipo,
      };
    });
  // El redondeo línea a línea puede descuadrar el total un céntimo respecto
  // a la valoración: se ajusta en la última línea con importe.
  const brutoValoracion = Math.round((v?.lineas ?? []).reduce((s, l) => s + (Number(l.importe) || 0), 0) * 100) / 100;
  const brutoLineas = Math.round(lineas.reduce((s, l) => s + l.precioUnitario * 1.21, 0) * 100) / 100;
  const diferencia = Math.round((brutoValoracion - brutoLineas) * 100) / 100;
  if (diferencia !== 0 && lineas.length) {
    const ultima = lineas[lineas.length - 1];
    ultima.precioUnitario = Math.round((ultima.precioUnitario + diferencia / 1.21) * 100) / 100;
  }
  return lineas;
}
async function crearOrden(datos) {
  // Contador atómico y desacoplado del documento Empresa: evita contención
  // y duplicados bajo alta concurrencia.
  const numero = await tomarNumeroOrdenTrabajoAtomico();

  let vehiculoId = datos.vehiculo;
  if (!vehiculoId && datos.matricula) {
    const v = await Vehiculo.findOne({ matricula: normalizarMatricula(datos.matricula) }).lean();
    if (v) vehiculoId = v._id;
  }

  const lineas = Array.isArray(datos.lineas) ? datos.lineas.filter((l) => l.descripcion) : [];
  return OrdenTrabajo.create({
    numero,
    vehiculo: vehiculoId,
    matricula: normalizarMatricula(datos.matricula),
    cliente: datos.cliente,
    clienteNombre: datos.clienteNombre,
    telefono: datos.telefono,
    citaRecepcion: datos.citaRecepcion,
    personaRecepcion: datos.personaRecepcion,
    trabajos: Array.isArray(datos.trabajos) ? datos.trabajos : [],
    motivo: datos.motivo,
    notasInternas: datos.notasInternas,
    km: datos.km,
    estado: ESTADOS_OT.includes(datos.estado) ? datos.estado : "recepcion",
    estadoActualizadoEn: new Date(),
    fechaEntrada: datos.fechaEntrada ? new Date(datos.fechaEntrada) : undefined,
    fechaEntregaPrevista: datos.fechaEntregaPrevista ? new Date(datos.fechaEntregaPrevista) : undefined,
    lineas,
    total: lineas.length ? calcularTotales(lineas).total : 0,
    aseguradora: datos.aseguradora || undefined,
    numeroSiniestro: datos.numeroSiniestro,
    franquicia: Number(datos.franquicia) > 0 ? Number(datos.franquicia) : 0,
    facturarA: datos.aseguradora && datos.facturarA === "aseguradora" ? "aseguradora" : "cliente",
    presupuesto: datos.presupuesto || undefined,
    presupuestoNumero: datos.presupuestoNumero || undefined,
    presupuestos: datos.presupuestos ?? (datos.presupuesto ? [datos.presupuesto] : []),
    presupuestosNumeros: datos.presupuestosNumeros ?? (datos.presupuestoNumero ? [datos.presupuestoNumero] : []),
  });
}

export default router;
