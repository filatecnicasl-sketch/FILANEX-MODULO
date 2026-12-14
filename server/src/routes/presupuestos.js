import { Router } from "express";
import Presupuesto from "../models/Presupuesto.js";
import FacturaVenta from "../models/FacturaVenta.js";
import AlbaranVenta from "../models/AlbaranVenta.js";
import Empresa from "../models/Empresa.js";
import { calcularTotales, limpiarLineas } from "../services/totales.js";
import { metodoPagoDefecto, vencimientosMetodoPago } from "../services/metodos-pago.js";
import { tomarNumeroAtomico } from "../services/numeracion.js";
import { moverStock } from "../services/stock.js";

const router = Router();

router.get("/", async (req, res, next) => {
  try {
    const lista = await Presupuesto.find()
      .populate("cliente", "nombre nif telefono comunicaciones")
      .sort({ createdAt: -1 })
      .limit(200);
    res.json(lista);
  } catch (err) {
    next(err);
  }
});

router.post("/", async (req, res, next) => {
  try {
    const { cliente } = req.body;
    const lineas = limpiarLineas(req.body.lineas);
    if (!cliente || !lineas) {
      return res.status(400).json({ error: "cliente y al menos una línea con descripción son obligatorios" });
    }
    const empresa = await Empresa.findOne();
    if (!empresa) return res.status(503).json({ error: "No hay empresa configurada" });

    const { numero, serieNumero } = await tomarNumeroAtomico(empresa, "presupuestoVenta");

    const presupuesto = await Presupuesto.create({
      ...req.body,
      lineas,
      ...calcularTotales(lineas),
      empresa: empresa._id,
      numero,
      serieNumero,
    });
    res.status(201).json(presupuesto);
  } catch (err) {
    next(err);
  }
});

router.post("/:id/estado", async (req, res, next) => {
  try {
    const { estado } = req.body;
    if (!["enviado", "aceptado", "rechazado"].includes(estado)) {
      return res.status(400).json({ error: "estado debe ser enviado, aceptado o rechazado" });
    }
    const p = await Presupuesto.findOneAndUpdate({ _id: req.params.id, estado: { $ne: "facturado" }, facturaVenta: null, albaranVenta: null, "conversion.fecha": { $exists: false } }, { estado }, { new: true });
    if (!p) return res.status(await Presupuesto.exists({ _id: req.params.id }) ? 409 : 404).json({ error: "El presupuesto no existe o está convertido o en proceso de conversión." });
    res.json(p);
  } catch (err) {
    next(err);
  }
});

// Borra un presupuesto. No es documento fiscal (sin VeriFactu ni stock), así
// que se puede eliminar; solo se bloquea si ya se convirtió en albarán o
// factura, para no romper la trazabilidad de esos documentos.
router.delete("/:id", async (req, res, next) => {
  try {
    const p = await Presupuesto.findById(req.params.id);
    if (!p) return res.status(404).json({ error: "Presupuesto no encontrado" });
    if (p.facturaVenta || p.estado === "facturado") {
      return res.status(409).json({ error: "El presupuesto ya está facturado: no se puede borrar" });
    }
    if (p.albaranVenta) {
      return res.status(409).json({ error: "El presupuesto ya tiene un albarán creado: no se puede borrar" });
    }
    if (p.trabajoCarpinteria) {
      return res.status(409).json({ error: "El presupuesto está vinculado a un trabajo de carpintería: no se puede borrar" });
    }
    const borrado = await Presupuesto.deleteOne({ _id: p._id, estado: { $ne: "facturado" }, facturaVenta: null, albaranVenta: null, trabajoCarpinteria: null, "conversion.fecha": { $exists: false } });
    if (!borrado.deletedCount) return res.status(409).json({ error: "El presupuesto ha cambiado o está en proceso de conversión: no se puede borrar." });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Edita un presupuesto. Los presupuestos no tienen registro VeriFactu ni
// mueven stock, así que se pueden modificar libremente; eso sí, uno ya
// convertido (facturado o con albarán creado) queda bloqueado.
router.put("/:id", async (req, res, next) => {
  try {
    const p = await Presupuesto.findById(req.params.id);
    if (!p) return res.status(404).json({ error: "Presupuesto no encontrado" });
    if (p.facturaVenta || p.estado === "facturado") {
      return res.status(409).json({ error: "Un presupuesto ya facturado no se puede modificar" });
    }
    if (p.albaranVenta) {
      return res.status(409).json({ error: "El presupuesto ya tiene un albarán creado: no se puede modificar" });
    }
    const { cliente } = req.body;
    const clienteOriginal = p.cliente;
    if (p.trabajoCarpinteria && String(cliente) !== String(p.cliente)) return res.status(409).json({ error: "No puedes cambiar el cliente de un presupuesto vinculado a un trabajo de carpintería." });
    const lineas = limpiarLineas(req.body.lineas);
    if (!cliente || !lineas) {
      return res.status(400).json({ error: "cliente y al menos una línea con descripción son obligatorios" });
    }
    p.cliente = cliente;
    p.lineas = lineas;
    Object.assign(p, calcularTotales(lineas));
    if (req.body.fecha) p.fecha = new Date(req.body.fecha);
    if (req.body.direccionEntrega !== undefined) p.direccionEntrega = req.body.direccionEntrega;
    if (req.body.notas !== undefined) p.notas = req.body.notas;
    if (req.body.validezDias !== undefined) p.validezDias = req.body.validezDias;
    await p.validate();
    const cambios = {};
    for (const campo of ["cliente", "lineas", "baseImponible", "cuotaIva", "total", "fecha", "direccionEntrega", "notas", "validezDias"]) {
      if (p.isModified(campo)) cambios[campo] = p.get(campo);
    }
    const filtro = { _id: p._id, __v: p.__v ?? null, cliente: clienteOriginal, estado: { $ne: "facturado" }, facturaVenta: null, albaranVenta: null, "conversion.fecha": { $exists: false } };
    if (String(cliente) !== String(clienteOriginal)) filtro.trabajoCarpinteria = null;
    const actualizado = await Presupuesto.findOneAndUpdate(filtro, { $set: cambios, $inc: { __v: 1 } }, { new: true, runValidators: true });
    if (!actualizado) return res.status(409).json({ error: "El presupuesto ha cambiado o está en proceso de conversión: vuelve a abrirlo." });
    res.json(actualizado);
  } catch (err) {
    next(err);
  }
});

// Convierte el presupuesto en factura (borrador lista para emitir).
router.post("/:id/facturar", async (req, res, next) => {
  try {
    let p = await Presupuesto.findById(req.params.id);
    if (!p) return res.status(404).json({ error: "Presupuesto no encontrado" });
    if (p.estado === "facturado") {
      return res.status(409).json({ error: "El presupuesto ya está facturado" });
    }
    if (p.albaranVenta) return res.status(409).json({ error: "El presupuesto ya tiene albarán; factúralo desde ese albarán" });
    const empresa = await Empresa.findById(p.empresa) ?? (await Empresa.findOne());
    const metodoPago = metodoPagoDefecto(empresa);
    const fechaExpedicion = new Date();
    const ahora = new Date();
    const reserva = await Presupuesto.findOneAndUpdate(
      { _id: p._id, estado: { $ne: "facturado" }, facturaVenta: null, albaranVenta: null, "conversion.fecha": { $exists: false } },
      { $set: { conversion: { fecha: ahora } } },
      { new: true }
    );
    if (!reserva) return res.status(409).json({ error: "El presupuesto ya está convertido o hay una conversión en curso" });
    p = reserva;
    let factura;
    try {
      factura = await FacturaVenta.create({
      empresa: p.empresa,
      cliente: p.cliente,
      direccionEntrega: p.direccionEntrega,
      lineas: p.lineas,
      baseImponible: p.baseImponible,
      cuotaIva: p.cuotaIva,
      total: p.total,
      fechaExpedicion,
      metodoPago,
      ...vencimientosMetodoPago(empresa, metodoPago, p.total, fechaExpedicion),
      origen: { presupuesto: p._id, presupuestos: [p._id] },
    });
    p.estado = "facturado";
    p.facturaVenta = factura._id;
    await p.save();
    res.status(201).json(factura);
    } catch (error) {
      console.error("Error al convertir presupuesto en factura; requiere revisión:", error);
      return res.status(500).json({ error: "No se pudo confirmar la conversión. Antes de reintentar, revisa la factura y contacta con soporte." });
    }
  } catch (err) {
    next(err);
  }
});

// Convierte el presupuesto en albarán de venta (pendiente de facturar).
router.post("/:id/albaran", async (req, res, next) => {
  try {
    let p = await Presupuesto.findById(req.params.id);
    if (!p) return res.status(404).json({ error: "Presupuesto no encontrado" });
    if (p.facturaVenta) return res.status(409).json({ error: "El presupuesto ya está facturado" });
    if (p.albaranVenta) return res.status(409).json({ error: "El presupuesto ya tiene albarán" });
    const empresa = await Empresa.findById(p.empresa) ?? (await Empresa.findOne());
    if (!empresa) return res.status(503).json({ error: "No hay empresa configurada" });
    const ahora = new Date();
    const reserva = await Presupuesto.findOneAndUpdate(
      { _id: p._id, facturaVenta: null, albaranVenta: null, "conversion.fecha": { $exists: false } },
      { $set: { conversion: { fecha: ahora } } },
      { new: true }
    );
    if (!reserva) return res.status(409).json({ error: "El presupuesto ya tiene un albarán o hay una conversión en curso" });
    p = reserva;
    let albaran;
    try {
    const { serie, numero, serieNumero } = await tomarNumeroAtomico(empresa, "albaranVenta");
    albaran = await AlbaranVenta.create({
      empresa: p.empresa,
      cliente: p.cliente,
      direccionEntrega: p.direccionEntrega,
      lineas: p.lineas,
      notas: p.notas,
      serie,
      numero,
      serieNumero,
      origen: { presupuesto: p._id, presupuestos: [p._id] },
      conversion: { fecha: ahora },
    });
    p.albaranVenta = albaran._id;
    await p.save();
    // Salida de stock: la mercancía sale con el albarán. La factura que se
    // genere después de este albarán no lo volverá a descontar.
    await moverStock(albaran.lineas, -1, { estricto: true });
    albaran.conversion = undefined;
    await albaran.save();
    res.status(201).json(albaran);
    } catch (error) {
      console.error("Error al convertir presupuesto en albarán; requiere revisión:", error);
      return res.status(500).json({ error: "No se pudo confirmar la conversión. Antes de reintentar, revisa el albarán y el stock y contacta con soporte." });
    }
  } catch (err) {
    next(err);
  }
});

export default router;
