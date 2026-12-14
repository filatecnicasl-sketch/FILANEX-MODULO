import { Router } from "express";
import AlbaranVenta from "../models/AlbaranVenta.js";
import FacturaVenta from "../models/FacturaVenta.js";
import Empresa from "../models/Empresa.js";
import Presupuesto from "../models/Presupuesto.js";
import { calcularTotales, limpiarLineas } from "../services/totales.js";
import { metodoPagoDefecto, vencimientosMetodoPago } from "../services/metodos-pago.js";
import { tomarNumeroAtomico } from "../services/numeracion.js";
import { validarNIF, normalizarNIF } from "../services/validacion.js";
import { guardarArchivo, urlPublica } from "../services/storage.js";
import { slugActual } from "../models/tenant.js";
import { moverStock } from "../services/stock.js";

const router = Router();

router.get("/", async (req, res, next) => {
  try {
    const filtro = req.query.estado ? { estado: req.query.estado } : {};
    const lista = await AlbaranVenta.find(filtro)
      .populate("cliente", "nombre nif telefono comunicaciones")
      .sort({ numero: 1 })
      .limit(200);
    res.json(lista);
  } catch (err) {
    next(err);
  }
});

router.post("/", async (req, res, next) => {
  let albaran;
  try {
    const { cliente } = req.body;
    const lineas = limpiarLineas(req.body.lineas);
    if (!cliente || !lineas) {
      return res.status(400).json({ error: "cliente y al menos una línea con descripción son obligatorios" });
    }
    const empresa = await Empresa.findOne();
    if (!empresa) return res.status(503).json({ error: "No hay empresa configurada" });

    const { numero, serieNumero } = await tomarNumeroAtomico(empresa, "albaranVenta");

    albaran = await AlbaranVenta.create({
      ...req.body,
      lineas,
      empresa: empresa._id,
      numero,
      serieNumero,
      conversion: { fecha: new Date() },
    });
    // Salida de stock: la mercancía sale al hacer el albarán de entrega.
    // Cuando se facture, la factura no lo vuelve a descontar.
    await moverStock(lineas, -1, { estricto: true });
    albaran.conversion = undefined;
    await albaran.save();
    res.status(201).json(albaran);
  } catch (err) {
    if (albaran) {
      console.error("Error al crear albarán; requiere revisión:", err);
      return res.status(500).json({ error: "No se pudo confirmar el albarán. Antes de reintentar, revisa el documento y el stock y contacta con soporte." });
    }
    next(err);
  }
});

// Edita un albarán pendiente (cliente, líneas, notas).
router.put("/:id", async (req, res, next) => {
  let bloqueado = false;
  try {
    let albaran = await AlbaranVenta.findById(req.params.id);
    if (!albaran) return res.status(404).json({ error: "Albarán no encontrado" });
    if (albaran.estado !== "pendiente") {
      return res.status(409).json({ error: "Un albarán ya facturado no se puede modificar" });
    }
    const { cliente } = req.body;
    const lineas = limpiarLineas(req.body.lineas);
    if (!cliente || !lineas) {
      return res.status(400).json({ error: "cliente y al menos una línea con descripción son obligatorios" });
    }
    const filtro = { _id: albaran._id, cliente: albaran.cliente, estado: "pendiente", facturaVenta: null, "conversion.fecha": { $exists: false } };
    if (String(cliente) !== String(albaran.cliente)) {
      filtro["origen.presupuesto"] = null;
      filtro["origen.presupuestos.0"] = { $exists: false };
    }
    albaran = await AlbaranVenta.findOneAndUpdate(filtro, { $set: { conversion: { fecha: new Date() } } }, { new: true });
    if (!albaran) return res.status(409).json({ error: "El albarán ha cambiado, está vinculado a un presupuesto o tiene una operación en curso." });
    bloqueado = true;
    albaran.cliente = cliente;
    // Ajuste de stock: vuelven las líneas antiguas y salen las nuevas.
    await moverStock(albaran.lineas, +1, { estricto: true });
    albaran.lineas = lineas;
    await moverStock(lineas, -1, { estricto: true });
    if (req.body.fecha) albaran.fecha = new Date(req.body.fecha);
    if (req.body.direccionEntrega !== undefined) albaran.direccionEntrega = req.body.direccionEntrega;
    if (req.body.notas !== undefined) albaran.notas = req.body.notas;
    albaran.conversion = undefined;
    await albaran.save();
    res.json(albaran);
  } catch (err) {
    if (bloqueado) {
      console.error("Error al modificar albarán; requiere revisión:", err);
      return res.status(500).json({ error: "No se pudo confirmar la modificación. Antes de reintentar, revisa el albarán y el stock y contacta con soporte." });
    }
    next(err);
  }
});

// Borra un albarán pendiente. Uno facturado no se borra: cuelga de una factura.
router.delete("/:id", async (req, res, next) => {
  let bloqueado = false;
  try {
    let albaran = await AlbaranVenta.findById(req.params.id);
    if (!albaran) return res.status(404).json({ error: "Albarán no encontrado" });
    if (albaran.estado !== "pendiente") {
      return res.status(409).json({ error: "Un albarán ya facturado no se puede borrar" });
    }
    if (albaran.origen?.presupuesto || albaran.origen?.presupuestos?.length) return res.status(409).json({ error: "El albarán está vinculado a un presupuesto: no se puede borrar" });
    const fechaBloqueo = new Date();
    albaran = await AlbaranVenta.findOneAndUpdate({ _id: albaran._id, estado: "pendiente", facturaVenta: null, "origen.presupuesto": null, "origen.presupuestos.0": { $exists: false }, "conversion.fecha": { $exists: false } }, { $set: { conversion: { fecha: fechaBloqueo } } }, { new: true });
    if (!albaran) return res.status(409).json({ error: "El albarán ha cambiado o tiene una operación en curso: no se puede borrar." });
    bloqueado = true;
    // La mercancía del albarán borrado vuelve al almacén.
    await moverStock(albaran.lineas, +1, { estricto: true });
    const borrado = await AlbaranVenta.deleteOne({ _id: albaran._id, estado: "pendiente", "conversion.fecha": fechaBloqueo });
    if (!borrado.deletedCount) throw new Error("No se pudo confirmar el borrado del albarán");
    res.json({ ok: true });
  } catch (err) {
    if (bloqueado) {
      console.error("Error al borrar albarán; requiere revisión:", err);
      return res.status(500).json({ error: "No se pudo confirmar el borrado. Antes de reintentar, revisa el albarán y el stock y contacta con soporte." });
    }
    next(err);
  }
});

// Factura uno o varios albaranes pendientes del MISMO cliente en una sola factura.
router.post("/facturar", async (req, res, next) => {
  const reservados = [];
  let factura;
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ error: "ids de albaranes obligatorios" });
    }
    if (new Set(ids.map(String)).size !== ids.length) return res.status(400).json({ error: "Hay albaranes repetidos en la solicitud" });
    let albaranes = await AlbaranVenta.find({ _id: { $in: ids }, estado: "pendiente" });
    if (albaranes.length !== ids.length) {
      return res.status(409).json({ error: "Algún albarán no existe o ya está facturado" });
    }
    const clientes = new Set(albaranes.map((a) => String(a.cliente)));
    if (clientes.size > 1) {
      return res.status(400).json({ error: "Todos los albaranes deben ser del mismo cliente" });
    }
    const ahora = new Date();
    const albaranesReservados = [];
    for (const id of ids) {
      const reservado = await AlbaranVenta.findOneAndUpdate(
        { _id: id, estado: "pendiente", facturaVenta: null, "conversion.fecha": { $exists: false } },
        { $set: { conversion: { fecha: ahora } } },
        { new: true }
      );
      if (!reservado) {
        await AlbaranVenta.updateMany({ _id: { $in: reservados }, estado: "pendiente", "conversion.fecha": ahora }, { $unset: { conversion: "" } });
        return res.status(409).json({ error: "Algún albarán ya está facturado o tiene una conversión en curso" });
      }
      reservados.push(id);
      albaranesReservados.push(reservado);
    }
    albaranes = albaranesReservados;
    if (new Set(albaranes.map((albaran) => String(albaran.cliente))).size > 1) {
      await AlbaranVenta.updateMany({ _id: { $in: reservados }, estado: "pendiente", "conversion.fecha": ahora }, { $unset: { conversion: "" } });
      return res.status(409).json({ error: "Algún albarán ha cambiado de cliente: vuelve a seleccionarlos." });
    }

    const lineas = albaranes.flatMap((a) =>
      a.lineas.map((l) => ({ ...l.toObject(), descripcion: `[Albarán ${a.serieNumero}] ${l.descripcion}` }))
    );
    const empresa = await Empresa.findOne();
    const conEntrega = albaranes.find((a) => a.direccionEntrega?.calle);
    const idsPresupuestos = [...new Set(albaranes.flatMap((a) => [
      a.origen?.presupuesto ? String(a.origen.presupuesto) : null,
      ...(a.origen?.presupuestos ?? []).map(String),
    ]).filter(Boolean))];
    const ordenes = [...new Set(albaranes
      .map((a) => a.origen?.ordenTrabajo)
      .filter(Boolean)
      .map(String))];
    const metodoPago = metodoPagoDefecto(empresa);
    const totales = calcularTotales(lineas);
    factura = await FacturaVenta.create({
      empresa: albaranes[0].empresa,
      cliente: albaranes[0].cliente,
      direccionEntrega: conEntrega?.direccionEntrega,
      lineas,
      ...totales,
      metodoPago,
      fechaExpedicion: ahora,
      ...vencimientosMetodoPago(empresa, metodoPago, totales.total, ahora),
      origen: {
        albaranes: albaranes.map((a) => a._id),
        presupuesto: idsPresupuestos[0],
        presupuestos: idsPresupuestos,
        ordenTrabajo: ordenes.length === 1 ? ordenes[0] : undefined,
      },
    });
    const actualizados = await AlbaranVenta.updateMany(
      { _id: { $in: ids }, estado: "pendiente", "conversion.fecha": ahora },
      { estado: "facturado", facturaVenta: factura._id }
    );
    if (actualizados.modifiedCount !== ids.length) throw new Error("No se pudieron cerrar todos los albaranes convertidos");
    if (idsPresupuestos.length > 0) {
      await Presupuesto.updateMany(
        { _id: { $in: idsPresupuestos } },
        { estado: "facturado", facturaVenta: factura._id }
      );
    }
    res.status(201).json(factura);
  } catch (err) {
    if (reservados.length) {
      console.error("Error al facturar albaranes; requiere revisión:", err);
      return res.status(500).json({ error: "No se pudo confirmar la facturación. Antes de reintentar, revisa los albaranes y la factura y contacta con soporte." });
    }
    next(err);
  }
});

// Firma de entrega del material (móvil/tableta): nombre + DNI de quien recoge
// y la imagen de la firma dibujada en pantalla. Sustituye al albarán impreso.
router.post("/:id/firma", async (req, res, next) => {
  try {
    const { nombre, dni, imagen } = req.body;
    if (!String(nombre ?? "").trim()) {
      return res.status(400).json({ error: "El nombre de quien recoge es obligatorio" });
    }
    if (!validarNIF(dni)) {
      return res.status(400).json({ error: "El DNI/NIE de quien recoge no es válido" });
    }
    const m = String(imagen ?? "").match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
    if (!m) return res.status(400).json({ error: "La firma es obligatoria" });
    const buffer = Buffer.from(m[1], "base64");
    if (buffer.length > 300 * 1024) {
      return res.status(400).json({ error: "Imagen de firma demasiado grande" });
    }
    const albaran = await AlbaranVenta.findById(req.params.id);
    if (!albaran) return res.status(404).json({ error: "Albarán no encontrado" });
    if (albaran.firmaEntrega?.fecha) {
      return res.status(409).json({ error: "Este albarán ya está firmado" });
    }
    const archivo = `albaran-${albaran._id}.png`;
    const remoto = `uploads/${slugActual()}/firmas/${archivo}`;
    await guardarArchivo(remoto, buffer, "image/png");
    albaran.firmaEntrega = {
      nombre: String(nombre).trim(),
      dni: normalizarNIF(dni),
      imagen: urlPublica(remoto),
      fecha: new Date(),
    };
    await albaran.save();
    res.json(albaran.firmaEntrega);
  } catch (err) {
    next(err);
  }
});

export default router;
