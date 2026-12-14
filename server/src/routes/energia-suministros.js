import { Router } from "express";
import Cliente from "../models/Cliente.js";
import { siguienteCodigoFicha } from "../services/codigoFicha.js";
import { nifIdentificativo } from "../services/identidadCliente.js";
import { validarNIF } from "../services/validacion.js";
import Suministro, { normalizarCups } from "../models/Suministro.js";
import Comercializadora from "../models/Comercializadora.js";
import CanalDistribucion from "../models/CanalDistribucion.js";
import ConsumoEnergia from "../models/ConsumoEnergia.js";
import { extraerFacturaEnergia } from "../services/ocr-gemini.js";
import { uploadMemoria, borrarSubida } from "../middleware/upload.js";
import { contextoTrasSubida } from "../middleware/empresa.js";
import { guardarArchivo, urlPublica } from "../services/storage.js";
import { slugActual } from "../models/tenant.js";
import { avisosDetalleFactura, detalleDesdeOcr, normalizarDetalleFactura } from "../services/factura-luz-detalle.js";
import { periodoDesdeHace } from "../services/energia-stats.js";

// CRUD de puntos de suministro (Energía). Se monta dentro del router de
// energia, que ya aplica el guard requiereModulo("energia").
const router = Router();

const CAMPOS = [
  "cups", "tipo", "cliente", "comercializadora", "canalDistribucion", "direccion",
  "tarifa", "potenciaPunta", "potenciaValle", "potencias", "consumoAnual", "presupuestoAnual", "estado",
  "fechaAlta", "fechaFin", "notas",
];

const RE_CUPS = /^ES[0-9A-Z]{20}$/; // 22 caracteres: ES + 20

function limpiar(body) {
  const datos = {};
  for (const c of CAMPOS) {
    if (body[c] === undefined) continue;
    datos[c] = body[c];
  }
  for (const n of ["potenciaPunta", "potenciaValle", "consumoAnual", "presupuestoAnual"]) {
    if (datos[n] !== undefined) datos[n] = Math.max(0, Number(datos[n]) || 0);
  }
  // Potencias por periodo (3.0TD/6.XTD): hasta 6 valores en kW (P1…P6).
  if (datos.potencias !== undefined) {
    datos.potencias = (Array.isArray(datos.potencias) ? datos.potencias : [])
      .slice(0, 6)
      .map((p) => Math.max(0, Number(p) || 0));
  }
  if (body.facturaDetalle !== undefined) {
    const detalle = normalizarDetalleFactura(body.facturaDetalle);
    if (detalle) datos.facturaDetalle = detalle;
  }
  if (datos.fechaAlta === "") datos.fechaAlta = undefined;
  if (datos.fechaAlta) datos.fechaAlta = new Date(datos.fechaAlta);
  return datos;
}

// Guarda los nombres desnormalizados a partir de las referencias.
async function denormalizar(datos) {
  if (datos.cliente === null || datos.cliente === "") {
    datos.cliente = undefined;
    datos.clienteNombre = undefined;
  } else if (datos.cliente) {
    const c = await Cliente.findById(datos.cliente).lean();
    datos.clienteNombre = c?.nombre ?? undefined;
  }
  if (datos.comercializadora === null || datos.comercializadora === "") {
    datos.comercializadora = undefined;
    datos.comercializadoraNombre = undefined;
  } else if (datos.comercializadora) {
    const c = await Comercializadora.findById(datos.comercializadora).lean();
    datos.comercializadoraNombre = c?.nombre ?? undefined;
  }
  if (datos.canalDistribucion === null || datos.canalDistribucion === "") {
    datos.canalDistribucion = undefined;
    datos.canalDistribucionNombre = undefined;
  } else if (datos.canalDistribucion) {
    const c = await CanalDistribucion.findById(datos.canalDistribucion).lean();
    datos.canalDistribucionNombre = c?.nombre ?? undefined;
  }
  return datos;
}

router.get("/", async (req, res, next) => {
  try {
    const filtro = {};
    if (req.query.tipo) filtro.tipo = req.query.tipo;
    if (req.query.estado) filtro.estado = req.query.estado;
    if (req.query.cliente) filtro.cliente = req.query.cliente;
    const lista = await Suministro.find(filtro)
      .sort({ cups: 1 })
      .populate("cliente", "nombre nif grupo")
      .populate("comercializadora", "nombre")
      .populate("canalDistribucion", "nombre comercializadora")
      .limit(500);

    // Agregado de los últimos 12 meses de consumos por suministro: kWh,
    // importe facturado, coste medio €/kWh (el "benchmarking" de la cartera)
    // y desviación respecto al presupuesto anual.
    const desde = periodoDesdeHace(11);
    const agg = await ConsumoEnergia.aggregate([
      { $match: { periodo: { $gte: desde } } },
      {
        $group: {
          _id: "$suministro",
          kwh12m: { $sum: "$kwh" },
          importe12m: { $sum: { $ifNull: ["$importe", 0] } },
        },
      },
    ]);
    const porId = new Map(agg.map((a) => [String(a._id), a]));

    const respuesta = lista.map((s) => {
      const doc = s.toObject();
      const a = porId.get(String(s._id));
      const kwh12m = Math.round((a?.kwh12m ?? 0) * 100) / 100;
      const importe12m = Math.round((a?.importe12m ?? 0) * 100) / 100;
      doc.consumo12mKwh = kwh12m;
      doc.importe12m = importe12m;
      doc.costeMedioKwh =
        kwh12m > 0 && importe12m > 0 ? Math.round((importe12m / kwh12m) * 10000) / 10000 : null;
      doc.desviacionPresupuesto =
        Number(s.presupuestoAnual) > 0
          ? Math.round((importe12m - s.presupuestoAnual) * 100) / 100
          : null;
      return doc;
    });
    res.json(respuesta);
  } catch (err) {
    next(err);
  }
});

async function clientesDelTitular(nif) {
  if (!validarNIF(nif)) return [];
  const patron = new RegExp("^[^A-Z0-9]*" + [...nif].join("[^A-Z0-9]*") + "[^A-Z0-9]*$", "i");
  return Cliente.find({ $or: [{ claveFiscal: nif }, { nif: patron }] })
    .select("nombre grupo archivado").limit(2).lean();
}

async function resolverTitular(datos, alta) {
  if (!alta) return;
  if (datos.cliente) throw Object.assign(new Error("Elige entre un cliente existente y el alta del titular"), { status: 400 });
  const texto = (valor, max = 200) => typeof valor === "string" ? valor.trim().slice(0, max) : "";
  const nombre = texto(alta.nombre);
  const nif = nifIdentificativo(alta.nif);
  if (!nombre || !validarNIF(nif)) throw Object.assign(new Error("Para dar de alta al titular, revisa el nombre y el NIF de la factura"), { status: 400 });
  async function buscar() {
    const fichas = await clientesDelTitular(nif);
    if (fichas.length > 1 || fichas[0]?.archivado) {
      throw Object.assign(new Error("Ese NIF tiene fichas duplicadas o archivadas. Revisa Clientes antes de asignar el titular."), { status: 409 });
    }
    return fichas[0];
  }
  let ficha = await buscar();
  if (!ficha) {
    const direccion = Object.fromEntries(["calle", "cp", "ciudad", "provincia"].map((campo) => [campo, texto(alta[campo])]).filter(([, valor]) => valor));
    try {
      ficha = await Cliente.create({ nombre, nif, codigo: await siguienteCodigoFicha(Cliente), direccion });
    } catch (error) {
      if (error.code !== 11000 && error.codigo !== "CONFLICTO_NIF") throw error;
      ficha = await buscar();
      if (!ficha) throw error;
    }
  }
  datos.cliente = ficha._id;
}

async function buscarComercializadora(nombre, nif) {
  const filtros = [];
  if (nombre) filtros.push({ nombre: new RegExp(`^${nombre.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") });
  if (validarNIF(nif)) filtros.push({ nif: new RegExp(`^\\s*${[...nif].join("[\\s.-]*")}\\s*$`, "i") });
  if (!filtros.length) return {};
  const fichas = await Comercializadora.find({ $or: filtros }).limit(2).lean();
  const fiscal = nifIdentificativo(fichas[0]?.nif);
  const conflicto = fichas.length > 1 || Boolean(nif && fiscal && nif !== fiscal);
  return { ficha: conflicto ? null : fichas[0], conflicto };
}

async function prepararAltaComercializadora(datos, alta) {
  if (!alta) return null;
  const campos = ["nombre", "nif", "calle", "cp", "ciudad", "telefono", "email"];
  const emisora = Object.fromEntries(campos.filter((campo) => typeof alta[campo] === "string" && alta[campo].trim())
    .map((campo) => [campo, alta[campo].trim().slice(0, 200)]));
  if (!emisora.nombre || datos.comercializadora) {
    throw Object.assign(new Error("Indica el nombre de la emisora o elige una comercializadora existente, no ambas opciones."), { status: 400 });
  }
  if (emisora.nif) {
    emisora.nif = nifIdentificativo(emisora.nif);
    if (!validarNIF(emisora.nif)) throw Object.assign(new Error("Revisa el NIF/CIF de la comercializadora o déjalo en blanco si no está confirmado."), { status: 400 });
  }
  const { ficha, conflicto } = await buscarComercializadora(emisora.nombre, emisora.nif);
  if (conflicto) throw Object.assign(new Error("Hay comercializadoras con datos contradictorios. Revisa el NIF y selecciona la ficha correcta."), { status: 409 });
  return { ficha, emisora };
}

async function vincularComercializadora(datos, alta) {
  if (!alta) return;
  const ficha = alta.ficha ?? await Comercializadora.create(alta.emisora);
  if (alta.ficha) {
    const completar = Object.fromEntries(Object.entries(alta.emisora)
      .filter(([campo, valor]) => campo !== "nombre" && !String(ficha[campo] ?? "").trim() && valor));
    if (Object.keys(completar).length) await Comercializadora.updateOne({ _id: ficha._id }, { $set: completar });
  }
  datos.comercializadora = ficha._id;
}

router.post("/", async (req, res, next) => {
  try {
    const datos = limpiar(req.body);
    if (!datos.cups) return res.status(400).json({ error: "El CUPS es obligatorio" });
    if (!RE_CUPS.test(datos.cups)) {
      return res.status(400).json({ error: "El CUPS debe tener 22 caracteres (ES + 20)" });
    }
    if (!["luz", "gas"].includes(datos.tipo)) {
      return res.status(400).json({ error: "El tipo debe ser luz o gas" });
    }
    if (datos.tipo !== "luz") delete datos.facturaDetalle;
    const duplicado = await Suministro.findOne({ cups: datos.cups });
    if (duplicado) return res.status(409).json({ error: `Ya existe un suministro con el CUPS ${datos.cups}` });
    if (req.body.altaTitular || req.body.altaComercializadora) await new Suministro(datos).validate();
    const altaComercializadora = await prepararAltaComercializadora(datos, req.body.altaComercializadora);
    await resolverTitular(datos, req.body.altaTitular);
    await vincularComercializadora(datos, altaComercializadora);
    await denormalizar(datos);
    const suministro = await Suministro.create(datos);
    res.status(201).json(suministro);
  } catch (err) {
    next(err);
  }
});

router.put("/:id", async (req, res, next) => {
  try {
    const datos = limpiar(req.body);
    const actual = await Suministro.findById(req.params.id);
    if (!actual) return res.status(404).json({ error: "Suministro no encontrado" });
    // El CUPS solo se valida si cambia: hay suministros antiguos (importados
    // de Excel) con CUPS que no cumplen el formato actual, y no pueden quedar
    // bloqueados al editar cualquier otro dato. Se corrige cuando se toca.
    if (datos.cups !== undefined && normalizarCups(datos.cups) !== actual.cups) {
      if (!RE_CUPS.test(datos.cups)) {
        return res.status(400).json({ error: "El CUPS debe tener 22 caracteres (ES + 20)" });
      }
      const duplicado = await Suministro.findOne({ cups: datos.cups, _id: { $ne: req.params.id } });
      if (duplicado) return res.status(409).json({ error: `Ya existe un suministro con el CUPS ${datos.cups}` });
    }
    if (datos.tipo !== undefined && !["luz", "gas"].includes(datos.tipo)) {
      return res.status(400).json({ error: "El tipo debe ser luz o gas" });
    }
    if (req.body.facturaDetalle !== undefined && (datos.tipo ?? actual.tipo) !== "luz") {
      return res.status(400).json({ error: "El desglose eléctrico solo se guarda en suministros de luz" });
    }
    if (datos.facturaDetalle && actual.facturaDetalle?.periodoHasta &&
        (!datos.facturaDetalle.periodoHasta || datos.facturaDetalle.periodoHasta < actual.facturaDetalle.periodoHasta)) {
      return res.status(409).json({ error: "La factura debe tener una fecha final igual o posterior a la ya guardada" });
    }
    if (req.body.altaTitular && actual.cliente) {
      return res.status(409).json({ error: "El suministro ya tiene un cliente. Revisa la titularidad antes de cambiar el vínculo." });
    }
    if (req.body.altaComercializadora) await new Suministro({ ...actual.toObject(), ...datos }).validate();
    const altaComercializadora = await prepararAltaComercializadora(datos, req.body.altaComercializadora);
    await resolverTitular(datos, req.body.altaTitular);
    await vincularComercializadora(datos, altaComercializadora);
    await denormalizar(datos);
    const cambio = { $set: datos };
    const filtro = { _id: actual._id, ...(req.body.altaTitular ? { cliente: null } : {}) };
    if (datos.facturaDetalle) {
      filtro.$or = [
        { "facturaDetalle.periodoHasta": { $exists: false } },
        ...(datos.facturaDetalle.periodoHasta ? [{ "facturaDetalle.periodoHasta": { $lte: datos.facturaDetalle.periodoHasta } }] : []),
      ];
    }
    const suministro = await Suministro.findOneAndUpdate(filtro, cambio, {
      new: true,
      omitUndefined: true,
    });
    if (!suministro) return res.status(409).json({ error: "El suministro ha cambiado; vuelve a abrirlo antes de guardar" });
    res.json(suministro);
  } catch (err) {
    next(err);
  }
});

router.delete("/:id", async (req, res, next) => {
  try {
    const suministro = await Suministro.findByIdAndDelete(req.params.id);
    if (!suministro) return res.status(404).json({ error: "Suministro no encontrado" });
    // Los archivos de su documentación también se borran del almacenamiento.
    for (const d of suministro.documentos ?? []) {
      await borrarSubida(d.url).catch(() => {});
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// --- Documentación del suministro ---
//
// Contratos, facturas, burofaxes de la distribuidora… Igual que los adjuntos
// de las citas del taller: PDF o imágenes, máximo 6 archivos de 30 MB por
// subida (las fotos pesadas se comprimen en el navegador antes de llegar),
// y cada archivo queda dentro de la carpeta del tenant.
const subidaDocumentos = uploadMemoria;

router.post(
  "/:id/documentos",
  [subidaDocumentos.array("archivos", 6), contextoTrasSubida],
  async (req, res, next) => {
    try {
      const suministro = await Suministro.findById(req.params.id);
      if (!suministro) return res.status(404).json({ error: "Suministro no encontrado" });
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
        const archivo = `sum-${suministro._id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`;
        const remoto = `uploads/${slug}/energia/suministros/${archivo}`;
        await guardarArchivo(remoto, f.buffer, f.mimetype);
        nuevos.push({ url: urlPublica(remoto), nombre: f.originalname || archivo, fecha: new Date() });
      }
      if (!nuevos.length) {
        return res.status(400).json({ error: "Solo se admiten archivos PDF o imágenes" });
      }
      suministro.documentos = [...(suministro.documentos ?? []), ...nuevos];
      await suministro.save();
      res.status(201).json(suministro.documentos);
    } catch (err) {
      next(err);
    }
  }
);

// Quita un documento del suministro (body: { url }) y borra el archivo.
router.delete("/:id/documentos", async (req, res, next) => {
  try {
    const { url } = req.body;
    const suministro = await Suministro.findById(req.params.id);
    if (!suministro) return res.status(404).json({ error: "Suministro no encontrado" });
    const antes = (suministro.documentos ?? []).length;
    suministro.documentos = (suministro.documentos ?? []).filter((d) => d.url !== url);
    if (suministro.documentos.length === antes) {
      return res.status(404).json({ error: "Documento no encontrado" });
    }
    await suministro.save();
    await borrarSubida(url).catch(() => {});
    res.json(suministro.documentos);
  } catch (err) {
    next(err);
  }
});

// --- Importar factura de luz/gas con IA ---
//
// El gancho del módulo: el cliente manda una foto o PDF de su factura y la
// IA extrae el suministro completo (CUPS, titular, comercializadora, tarifa,
// potencia, consumo). AQUÍ NO SE CREA NADA: se devuelve lo leído junto con
// las sugerencias (comercializadora y cliente ya existentes) para que el
// usuario lo verifique en el modal y confirme. Es el mismo criterio que el
// OCR de compras: nada se da de alta sin revisión.
const subida = uploadMemoria;

router.post("/ocr", subida.single("documento"), contextoTrasSubida, async (req, res, next) => {
  try {
    if (!req.file) {
      return res
        .status(400)
        .json({ error: "Falta el fichero (campo 'documento') o el tipo no es PDF/PNG/JPG/WEBP" });
    }
    const tiposValidos = ["application/pdf", "image/png", "image/jpeg", "image/webp"];
    if (!tiposValidos.includes(req.file.mimetype)) {
      return res
        .status(400)
        .json({ error: "Falta el fichero (campo 'documento') o el tipo no es PDF/PNG/JPG/WEBP" });
    }

    const extraccion = await extraerFacturaEnergia(req.file);
    const fechaUtc = (valor) => {
      if (typeof valor !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return NaN;
      const fecha = new Date(valor);
      return Number.isFinite(fecha.getTime()) && fecha.toISOString().slice(0, 10) === valor ? fecha.getTime() : NaN;
    };
    const diasEntreFechas = (fechaUtc(extraccion.periodoHasta) - fechaUtc(extraccion.periodoDesde)) / 86400000;
    const diasLeidos = Number.isSafeInteger(extraccion.diasPeriodo) && extraccion.diasPeriodo > 0;
    const diasPeriodo = diasLeidos ? extraccion.diasPeriodo : (diasEntreFechas > 0 ? diasEntreFechas : null);
    const preciosEnergia = Array.isArray(extraccion.preciosEnergia)
      ? extraccion.preciosEnergia.filter((linea) => typeof linea?.tramo === "string" && linea.tramo.trim() && Number.isFinite(linea.precio))
      : [];

    const potencias = Array(6).fill(null);
    const leerKw = (valor) => typeof valor === "number" && Number.isFinite(valor) && valor > 0 ? valor : null;
    if (extraccion.tipo === "luz" && Array.isArray(extraccion.potenciasPorPeriodo)) {
      const porPeriodo = new Map();
      for (const linea of extraccion.potenciasPorPeriodo) {
        if (typeof linea?.periodo !== "string" || !/^P[1-6]$/.test(linea.periodo)) continue;
        const kw = leerKw(linea.kw);
        if (kw == null) continue;
        const previo = porPeriodo.get(linea.periodo);
        porPeriodo.set(linea.periodo, previo === undefined || previo === kw ? kw : null);
      }
      for (const [periodo, kw] of porPeriodo) potencias[Number(periodo[1]) - 1] = kw;
    }

    const facturaDetalle = detalleDesdeOcr(extraccion);

    // Avisos para el modal (lo que conviene revisar antes de confirmar).
    const avisos = [...(extraccion._ocr?.avisos ?? [])];
    const confianza = extraccion.confianza ?? 0;
    if (confianza < 0.75) avisos.push(`Confianza OCR baja (${Math.round(confianza * 100)}%)`);

    // CUPS normalizado + aviso si ya existe (se ofrecerá editar el suyo).
    const cups = String(extraccion.cups ?? "").replace(/[\s-]/g, "").toUpperCase();
    const existente = cups ? await Suministro.findOne({ cups }).populate("cliente", "nombre") : null;
    if (existente) avisos.push(`El CUPS ya está dado de alta (${existente.cliente?.nombre ?? "sin cliente"})`);

    const nombreEmisora = String(extraccion.comercializadora?.nombre ?? "").trim().slice(0, 200);
    const nifEmisora = nifIdentificativo(extraccion.comercializadora?.nif);
    const { ficha: comercializadoraSugerida, conflicto: comercializadoraConflictiva } =
      await buscarComercializadora(nombreEmisora, validarNIF(nifEmisora) ? nifEmisora : null);
    if (comercializadoraConflictiva) avisos.push("La emisora coincide con fichas distintas o con un NIF diferente. Selecciona la comercializadora tras revisarla.");
    const dosPeriodos = extraccion.tipo === "luz" && /^2[.,]0/i.test(String(extraccion.tarifa ?? existente?.tarifa ?? "").trim());

    const nifTitular = nifIdentificativo(extraccion.titular?.nif);
    const fichasTitular = await clientesDelTitular(nifTitular);
    const coincidenciaConflictiva = fichasTitular.length > 1 || Boolean(fichasTitular[0]?.archivado);
    const ficha = coincidenciaConflictiva ? null : fichasTitular[0];
    const clienteSugerido = ficha ? { _id: ficha._id, nombre: ficha.nombre, grupo: ficha.grupo ?? null } : null;
    if (coincidenciaConflictiva) avisos.push("El NIF leído coincide con fichas duplicadas o archivadas; revisa Clientes antes de asignar el titular.");

    res.json({
      extraccion: {
        cups,
        tipo: extraccion.tipo,
        titular: extraccion.titular ?? {},
        comercializadora: extraccion.comercializadora ?? {},
        direccionSuministro: extraccion.direccionSuministro ?? {},
        tarifa: extraccion.tarifa,
        potenciaPunta: extraccion.tipo === "luz" ? leerKw(extraccion.potenciaPunta) ?? (dosPeriodos ? potencias[0] : null) : null,
        potenciaValle: extraccion.tipo === "luz" ? leerKw(extraccion.potenciaValle) ?? (dosPeriodos ? potencias[1] : null) : null,
        potencias,
        consumoAnual: extraccion.consumoAnual,
        consumoPeriodo: extraccion.consumoPeriodo,
        diasPeriodo,
        facturaDetalle,
        avisosFacturaDetalle: avisosDetalleFactura(facturaDetalle),
        diasPeriodoEstimados: diasPeriodo != null && !diasLeidos,
        preciosEnergia,
        importeTerminoEnergia: Number.isFinite(extraccion.importeTerminoEnergia) ? extraccion.importeTerminoEnergia : null,
        periodoDesde: extraccion.periodoDesde,
        periodoHasta: extraccion.periodoHasta,
        importeTotal: extraccion.importeTotal,
      },
      confianza,
      avisos,
      comercializadoraSugerida: comercializadoraSugerida
        ? { _id: comercializadoraSugerida._id, nombre: comercializadoraSugerida.nombre }
        : null,
      comercializadoraConflictiva: Boolean(comercializadoraConflictiva),
      clienteSugerido,
      nifTitularValido: validarNIF(nifTitular),
      coincidenciaConflictiva,
      suministroExistente: existente
        ? {
            _id: existente._id, cups: existente.cups, cliente: existente.cliente?.nombre ?? null,
            clienteId: existente.cliente?._id ?? existente.populated("cliente"),
            tarifa: existente.tarifa, potenciaPunta: existente.potenciaPunta,
            potenciaValle: existente.potenciaValle, potencias: existente.potencias,
            tieneFacturaDetalle: Boolean(existente.facturaDetalle),
            periodoHastaFactura: existente.facturaDetalle?.periodoHasta,
          }
        : null,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
