import { Router } from "express";
import mongoose from "mongoose";
import multer from "multer";
import { randomUUID } from "node:crypto";
import TrabajoCarpinteria from "../models/TrabajoCarpinteria.js";
import Cliente from "../models/Cliente.js";
import Articulo from "../models/Articulo.js";
import Presupuesto from "../models/Presupuesto.js";
import FacturaVenta from "../models/FacturaVenta.js";
import AlbaranVenta from "../models/AlbaranVenta.js";
import PedidoCompra from "../models/PedidoCompra.js";
import AlbaranCompra from "../models/AlbaranCompra.js";
import FacturaCompra from "../models/FacturaCompra.js";
import Empresa from "../models/Empresa.js";
import { requiereModulo } from "../config/modulos.js";
import { contextoTrasSubida } from "../middleware/empresa.js";
import { slugActual } from "../models/tenant.js";
import { guardarArchivo, leerArchivo, borrarArchivo } from "../services/storage.js";
import { calcularCostesCarpinteria } from "../services/costesCarpinteria.js";
import { validarPresupuestoVinculable } from "../services/presupuestoVinculable.js";
import { tomarNumeroAtomico } from "../services/numeracion.js";
import { calcularTotales, limpiarLineas } from "../services/totales.js";

const router = Router();
const subida = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const tipos = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);
const campos = ["cliente", "titulo", "descripcion", "direccionMontaje", "fechaPrevista", "fechaMontaje", "estado", "medidas", "materiales", "costes", "costesRealesCompletos", "notasFabricacion", "notasMontaje"];
const idValido = (id) => mongoose.isValidObjectId(id);

async function presupuestoVinculable(id, clienteId) {
  const resultado = await validarPresupuestoVinculable(TrabajoCarpinteria, id, null, clienteId);
  if (resultado.error) return resultado.error;
  if (resultado.presupuesto.albaranVenta || resultado.presupuesto.facturaVenta) return "El presupuesto ya tiene documentos de venta.";
  if (resultado.presupuesto.trabajoCarpinteria) return "El presupuesto ya está vinculado a un trabajo de carpintería.";
  return null;
}

const compras = {
  pedido: { modelo: PedidoCompra, campo: "pedidosCompra", ruta: "/compras/pedidos", referencia: (doc) => doc.numero },
  albaran: { modelo: AlbaranCompra, campo: "albaranesCompra", ruta: "/compras/albaranes", referencia: (doc) => doc.numero || doc.numeroAlbaran || "Sin referencia" },
  factura: { modelo: FacturaCompra, campo: "facturasCompra", ruta: "/compras/facturas", referencia: (doc) => doc.numeroFacturaProveedor || "Sin número de proveedor" },
};

router.use(requiereModulo("carpinteria"));

function datosPermitidos(body) {
  return Object.fromEntries(campos.filter((campo) => Object.hasOwn(body, campo)).map((campo) => [campo, body[campo]]));
}

async function validarReferencias(datos) {
  if (!idValido(datos.cliente)) return "Selecciona un cliente válido.";
  if (!await Cliente.exists({ _id: datos.cliente, archivado: { $ne: true } })) return "El cliente no existe o está archivado.";
  const articulos = (datos.materiales || []).map((material) => material.articulo).filter(Boolean);
  if (articulos.some((id) => !idValido(id))) return "Hay un artículo no válido.";
  const unicos = [...new Set(articulos.map(String))];
  if (unicos.length && await Articulo.countDocuments({ _id: { $in: unicos } }) !== unicos.length) return "Algún artículo no existe en esta empresa.";
  return null;
}

function errorValidacion(error, res, next) {
  if (error.name === "ValidationError" || error.name === "CastError") return res.status(400).json({ error: "Revisa los datos del trabajo: hay valores no válidos.", detalle: error.message });
  if (error.name === "VersionError" || error.code === 11000) return res.status(409).json({ error: "El trabajo o uno de sus documentos ha cambiado en otra sesión. Vuelve a abrirlo antes de continuar." });
  return next(error);
}

function datosVenta(documento) {
  const cobrado = Math.round((documento.cobros ?? []).reduce((suma, cobro) => suma + (Number(cobro.importe) || 0), 0) * 100) / 100;
  const total = Math.round((Number(documento.total) || 0) * 100) / 100;
  return { ...documento, cobrado, pendienteCobro: documento.estado === "emitida" && total > 0 && !documento.rectifica ? Math.round((total - cobrado) * 100) / 100 : null };
}

async function detalleTrabajo(id) {
  const trabajo = await TrabajoCarpinteria.findById(id).populate("cliente", "nombre codigo nif").lean();
  if (!trabajo) return null;
  const presupuesto = trabajo.presupuesto ? await Presupuesto.findById(trabajo.presupuesto).populate("cliente", "nombre nif").lean() : null;
  const filtroOrigen = trabajo.presupuesto ? { $or: [{ "origen.presupuestos": trabajo.presupuesto }, { "origen.presupuesto": trabajo.presupuesto }] } : { _id: null };
  const [facturasOriginales, albaranes, documentosCompra] = await Promise.all([
    FacturaVenta.find({ ...filtroOrigen, rectifica: null }).select("serieNumero fechaExpedicion total estado cobros vencimiento").sort({ createdAt: -1 }).lean(),
    AlbaranVenta.find(filtroOrigen).select("serieNumero fecha total estado factura").sort({ createdAt: -1 }).lean(),
    Promise.all(Object.entries(compras).map(async ([tipo, config]) => {
      const lista = await config.modelo.find({ trabajoCarpinteria: trabajo._id }).populate("proveedor", "nombre nif").lean();
      const seleccion = new Set((trabajo.comprasContabilizadas ?? []).map((item) => `${item.tipo}:${item.id}`));
      return lista.map((documento) => ({ ...documento, tipo, referencia: config.referencia(documento), ruta: config.ruta, contabilizado: seleccion.has(`${tipo}:${documento._id}`) }));
    })),
  ]);
  const rectificativas = facturasOriginales.length ? await FacturaVenta.find({ rectifica: { $in: facturasOriginales.map((factura) => factura._id) } }).select("serieNumero fechaExpedicion total estado cobros vencimiento rectifica").sort({ createdAt: -1 }).lean() : [];
  const facturas = [...facturasOriginales, ...rectificativas];
  const comprasVinculadas = documentosCompra.flat();
  const contabilizadas = comprasVinculadas.filter((documento) => documento.contabilizado);
  const referenciasTrabajo = new Set(Object.entries(compras).flatMap(([tipo, config]) => (trabajo[config.campo] ?? []).map((id) => `${tipo}:${id}`)));
  const referenciasDocumentos = new Set(comprasVinculadas.map((documento) => `${documento.tipo}:${documento._id}`));
  const vinculacionesIncompletas = referenciasTrabajo.size !== referenciasDocumentos.size || [...referenciasTrabajo].some((referencia) => !referenciasDocumentos.has(referencia));
  const resumenCostes = calcularCostesCarpinteria(trabajo, presupuesto, contabilizadas);
  if (vinculacionesIncompletas) {
    resumenCostes.real.completo = false;
    resumenCostes.real.vinculacionesIncompletas = true;
    resumenCostes.resultadoSinIva = null;
  }
  return { ...trabajo, presupuesto, facturas: facturas.map(datosVenta), albaranes, compras: comprasVinculadas, resumenCostes };
}

async function trabajoEditable(id) {
  if (!idValido(id)) return { error: [400, "Trabajo no válido."] };
  const trabajo = await TrabajoCarpinteria.findById(id);
  if (!trabajo) return { error: [404, "Trabajo no encontrado."] };
  if (trabajo.archivado) return { error: [409, "El trabajo está archivado."] };
  if (trabajo.reservaPresupuesto?.id) return { error: [409, "Hay un presupuesto pendiente de revisión. Contacta con soporte antes de modificar el trabajo."] };
  return { trabajo };
}

router.get("/trabajos", async (req, res, next) => {
  try {
    const filtro = req.query.archivados === "1" ? {} : { archivado: false };
    const trabajos = await TrabajoCarpinteria.find(filtro).select("cliente titulo estado archivado fechaPrevista").populate("cliente", "nombre codigo nif").sort({ updatedAt: -1 }).lean();
    res.json(trabajos);
  } catch (error) { next(error); }
});

router.get("/presupuestos-disponibles", async (req, res, next) => {
  try {
    if (!idValido(req.query.cliente)) return res.status(400).json({ error: "Cliente no válido." });
    const lista = await Presupuesto.find({ cliente: req.query.cliente }).select("cliente estado facturaVenta albaranVenta trabajoCarpinteria").lean();
    const disponibles = [];
    for (const presupuesto of lista) {
      const motivo = await presupuestoVinculable(presupuesto._id, req.query.cliente);
      if (!motivo) disponibles.push(presupuesto._id);
    }
    res.json(await Presupuesto.find({ _id: { $in: disponibles } }).select("serieNumero fecha estado total baseImponible facturaVenta albaranVenta").sort({ createdAt: -1 }).lean());
  } catch (error) { next(error); }
});

router.get("/compras-disponibles/:tipo", async (req, res, next) => {
  try {
    const config = compras[req.params.tipo];
    if (!config) return res.status(400).json({ error: "Tipo de compra no válido." });
    const lista = await config.modelo.find({ $or: [{ trabajoCarpinteria: { $exists: false } }, { trabajoCarpinteria: null }, { trabajoCarpinteria: req.query.trabajo }] }).populate("proveedor", "nombre nif").sort({ createdAt: -1 }).lean();
    res.json(lista.map((documento) => ({ ...documento, referencia: config.referencia(documento) })));
  } catch (error) { next(error); }
});

router.get("/trabajos/:id", async (req, res, next) => {
  try {
    if (!idValido(req.params.id)) return res.status(400).json({ error: "Trabajo no válido." });
    const detalle = await detalleTrabajo(req.params.id);
    if (!detalle) return res.status(404).json({ error: "Trabajo no encontrado." });
    res.json(detalle);
  } catch (error) { next(error); }
});

router.post("/trabajos", async (req, res, next) => {
  try {
    const datos = datosPermitidos(req.body);
    if (datos.estado === "aceptado") return res.status(400).json({ error: "Registra la aceptación expresamente desde la ficha guardada." });
    const error = await validarReferencias(datos);
    if (error) return res.status(400).json({ error });
    const trabajo = await TrabajoCarpinteria.create(datos);
    res.status(201).json(trabajo);
  } catch (error) { errorValidacion(error, res, next); }
});

router.put("/trabajos/:id", async (req, res, next) => {
  try {
    if (!Number.isInteger(req.body.version) || req.body.version < 0) return res.status(400).json({ error: "Vuelve a abrir el trabajo antes de guardarlo." });
    const { trabajo, error: noDisponible } = await trabajoEditable(req.params.id);
    if (noDisponible) return res.status(noDisponible[0]).json({ error: noDisponible[1] });
    if (trabajo.__v !== req.body.version) return res.status(409).json({ error: "El trabajo ha cambiado en otra sesión. Vuelve a abrirlo antes de guardar." });
    const datos = datosPermitidos(req.body);
    const error = await validarReferencias({ cliente: datos.cliente ?? trabajo.cliente, materiales: datos.materiales ?? trabajo.materiales });
    if (error) return res.status(400).json({ error });
    if (trabajo.presupuesto && datos.cliente && String(trabajo.cliente) !== String(datos.cliente)) return res.status(409).json({ error: "No se puede cambiar el cliente mientras exista un presupuesto vinculado." });
    if (datos.estado === "aceptado" && trabajo.estado === "pendiente_presupuesto" && !trabajo.aceptadoEn) return res.status(409).json({ error: "Usa Aceptar trabajo para registrar expresamente la aceptación." });
    trabajo.set(datos);
    await trabajo.save();
    res.json(trabajo);
  } catch (error) { errorValidacion(error, res, next); }
});

router.post("/trabajos/:id/aceptar", async (req, res, next) => {
  try {
    const { trabajo, error } = await trabajoEditable(req.params.id);
    if (error) return res.status(error[0]).json({ error: error[1] });
    if (trabajo.estado !== "pendiente_presupuesto") return res.status(409).json({ error: "Este trabajo ya no está pendiente de presupuesto." });
    trabajo.estado = "aceptado";
    trabajo.aceptadoEn = new Date();
    await trabajo.save();
    res.json(await detalleTrabajo(trabajo._id));
  } catch (error) { errorValidacion(error, res, next); }
});

router.post("/trabajos/:id/presupuesto", async (req, res, next) => {
  let reservado = false;
  try {
    const { trabajo, error } = await trabajoEditable(req.params.id);
    if (error) return res.status(error[0]).json({ error: error[1] });
    if (trabajo.presupuesto) return res.status(409).json({ error: "Este trabajo ya tiene un presupuesto vinculado." });
    const lineas = limpiarLineas(req.body.lineas);
    if (!lineas) return res.status(400).json({ error: "Añade al menos una línea con descripción al presupuesto." });
    const empresa = await Empresa.findOne();
    if (!empresa) return res.status(503).json({ error: "No hay empresa configurada." });
    const presupuestoId = new mongoose.Types.ObjectId();
    const reserva = await TrabajoCarpinteria.findOneAndUpdate(
      { _id: trabajo._id, cliente: trabajo.cliente, presupuesto: null, archivado: false, "reservaPresupuesto.id": { $exists: false }, __v: trabajo.__v },
      { $set: { reservaPresupuesto: { id: presupuestoId, fecha: new Date() } }, $inc: { __v: 1 } },
      { new: true }
    );
    if (!reserva) return res.status(409).json({ error: "El trabajo ha cambiado o tiene un presupuesto en curso. Vuelve a abrirlo." });
    reservado = true;
    const { numero, serieNumero } = await tomarNumeroAtomico(empresa, "presupuestoVenta");
    await Presupuesto.create({ _id: presupuestoId, cliente: reserva.cliente, trabajoCarpinteria: reserva._id, direccionEntrega: reserva.direccionMontaje ? { calle: reserva.direccionMontaje } : undefined, notas: req.body.notas, lineas, ...calcularTotales(lineas), empresa: empresa._id, numero, serieNumero });
    const vinculado = await TrabajoCarpinteria.findOneAndUpdate(
      { _id: reserva._id, presupuesto: null, "reservaPresupuesto.id": presupuestoId },
      { $set: { presupuesto: presupuestoId }, $unset: { reservaPresupuesto: "" }, $inc: { __v: 1 } },
      { new: true }
    );
    if (!vinculado) throw new Error("No se pudo confirmar el vínculo del presupuesto");
    res.status(201).json(await detalleTrabajo(reserva._id));
  } catch (error) {
    if (reservado) {
      console.error("Error al crear el presupuesto de carpintería; requiere revisión:", error);
      return res.status(500).json({ error: "No se pudo confirmar el presupuesto. Antes de reintentar, revisa el trabajo y contacta con soporte." });
    }
    errorValidacion(error, res, next);
  }
});

router.put("/trabajos/:id/presupuesto", async (req, res, next) => {
  let vinculado;
  try {
    const { trabajo, error } = await trabajoEditable(req.params.id);
    if (error) return res.status(error[0]).json({ error: error[1] });
    if (trabajo.presupuesto) return res.status(409).json({ error: "Este trabajo ya tiene un presupuesto vinculado." });
    if (!idValido(req.body.presupuestoId)) return res.status(400).json({ error: "Presupuesto no válido." });
    const motivo = await presupuestoVinculable(req.body.presupuestoId, trabajo.cliente);
    if (motivo) return res.status(409).json({ error: motivo });
    vinculado = await Presupuesto.findOneAndUpdate({ _id: req.body.presupuestoId, $or: [{ trabajoCarpinteria: { $exists: false } }, { trabajoCarpinteria: null }] }, { trabajoCarpinteria: trabajo._id }, { new: true });
    if (!vinculado) return res.status(409).json({ error: "El presupuesto ya está vinculado a otro trabajo." });
    const actualizado = await TrabajoCarpinteria.findOneAndUpdate({ _id: trabajo._id, presupuesto: null, archivado: false, "reservaPresupuesto.id": { $exists: false }, __v: trabajo.__v }, { $set: { presupuesto: vinculado._id }, $inc: { __v: 1 } }, { new: true });
    if (!actualizado) {
      await Presupuesto.updateOne({ _id: vinculado._id, trabajoCarpinteria: trabajo._id }, { $unset: { trabajoCarpinteria: "" } });
      return res.status(409).json({ error: "El trabajo ya tiene un presupuesto. Vuelve a abrirlo." });
    }
    res.json(await detalleTrabajo(trabajo._id));
  } catch (error) { errorValidacion(error, res, next); }
});

router.put("/trabajos/:id/compras", async (req, res, next) => {
  let documento;
  try {
    const { trabajo, error } = await trabajoEditable(req.params.id);
    if (error) return res.status(error[0]).json({ error: error[1] });
    const config = compras[req.body.tipo];
    if (!config || !idValido(req.body.compraId)) return res.status(400).json({ error: "Compra no válida." });
    if (req.body.contabilizar && req.body.tipo !== "factura") return res.status(400).json({ error: "Solo las facturas de compra se añaden al coste real." });
    if (req.body.contabilizar) {
      const factura = await FacturaCompra.findById(req.body.compraId).select("estado").lean();
      if (factura?.estado !== "validada") return res.status(409).json({ error: "Solo puedes contabilizar una factura de compra validada." });
    }
    const vincular = req.body.vincular !== false;
    if (vincular) {
      documento = await config.modelo.findOneAndUpdate({ _id: req.body.compraId, $or: [{ trabajoCarpinteria: { $exists: false } }, { trabajoCarpinteria: null }, { trabajoCarpinteria: trabajo._id }] }, { trabajoCarpinteria: trabajo._id }, { new: true });
      if (!documento) return res.status(409).json({ error: "El documento no existe o ya está vinculado a otro trabajo." });
      trabajo[config.campo].addToSet(documento._id);
    } else {
      documento = await config.modelo.findOneAndUpdate({ _id: req.body.compraId, trabajoCarpinteria: trabajo._id }, { $unset: { trabajoCarpinteria: "" } }, { new: true });
      if (!documento) return res.status(404).json({ error: "El documento no estaba vinculado a este trabajo." });
      trabajo[config.campo].pull(documento._id);
      trabajo.comprasContabilizadas = trabajo.comprasContabilizadas.filter((item) => String(item.id) !== String(documento._id));
      trabajo.costesRealesCompletos = false;
    }
    if (req.body.contabilizar !== undefined && req.body.tipo === "factura") {
      trabajo.comprasContabilizadas = trabajo.comprasContabilizadas.filter((item) => String(item.id) !== String(documento._id));
      if (req.body.contabilizar) trabajo.comprasContabilizadas.push({ tipo: "factura", id: documento._id });
      trabajo.costesRealesCompletos = false;
    }
    await trabajo.save();
    res.json(await detalleTrabajo(trabajo._id));
  } catch (error) {
    if (documento) {
      console.error("Error al vincular o desvincular una compra; requiere revisión:", error);
      return res.status(500).json({ error: "No se pudo confirmar la operación. Antes de reintentar, vuelve a abrir el trabajo y revisa la compra vinculada y sus costes." });
    }
    errorValidacion(error, res, next);
  }
});

router.post("/trabajos/:id/archivar", async (req, res, next) => {
  try {
    if (!Number.isInteger(req.body.version)) return res.status(400).json({ error: "Vuelve a abrir el trabajo antes de archivarlo." });
    const { trabajo, error } = await trabajoEditable(req.params.id);
    if (error) return res.status(error[0]).json({ error: error[1] });
    if (trabajo.__v !== req.body.version) return res.status(409).json({ error: "El trabajo ha cambiado en otra sesión. Vuelve a abrirlo antes de archivarlo." });
    trabajo.archivado = true;
    trabajo.archivadoEn = new Date();
    trabajo.archivoMotivo = "Archivo solicitado desde Carpintería";
    await trabajo.save();
    res.json(trabajo);
  } catch (error) { errorValidacion(error, res, next); }
});

router.delete("/trabajos/:id", (req, res) => res.status(409).json({ error: "Los trabajos no se eliminan físicamente. Archívalo para conservar sus relaciones e histórico." }));

router.post("/trabajos/:id/documentos", subida.single("archivo"), contextoTrasSubida, async (req, res, next) => {
  let clave;
  try {
    if (!req.file || !tipos.has(req.file.mimetype)) return res.status(400).json({ error: "Selecciona un PDF o una imagen JPEG, PNG o WebP de hasta 10 MB." });
    const { trabajo, error } = await trabajoEditable(req.params.id);
    if (error) return res.status(error[0]).json({ error: error[1] });
    const slug = slugActual();
    if (!slug || !/^[a-z0-9-]+$/i.test(slug)) return res.status(500).json({ error: "No se pudo identificar la empresa." });
    clave = `privados/${slug}/carpinteria/${trabajo._id}/${randomUUID()}`;
    await guardarArchivo(clave, req.file.buffer, req.file.mimetype);
    trabajo.documentos.push({ clave, nombre: req.file.originalname.slice(0, 255), tipo: req.file.mimetype });
    await trabajo.save();
    res.status(201).json(trabajo);
  } catch (error) {
    if (clave) await borrarArchivo(clave).catch(() => {});
    errorValidacion(error, res, next);
  }
});

router.get("/trabajos/:id/documentos/:documento", async (req, res, next) => {
  try {
    if (!idValido(req.params.id) || !idValido(req.params.documento)) return res.status(400).json({ error: "Documento no válido." });
    const trabajo = await TrabajoCarpinteria.findById(req.params.id);
    const documento = trabajo?.documentos.id(req.params.documento);
    if (!documento) return res.status(404).json({ error: "Documento no encontrado." });
    const slug = slugActual();
    if (!slug || !documento.clave.startsWith(`privados/${slug}/carpinteria/${trabajo._id}/`)) return res.status(403).json({ error: "Documento no disponible." });
    const contenido = await leerArchivo(documento.clave);
    res.set({ "Content-Type": documento.tipo, "Content-Disposition": "attachment", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" });
    res.send(contenido);
  } catch (error) { next(error); }
});

export default router;
