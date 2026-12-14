import { Router } from "express";
import FacturaCompra from "../models/FacturaCompra.js";
import AlbaranCompra from "../models/AlbaranCompra.js";
import Proveedor from "../models/Proveedor.js";
import Articulo from "../models/Articulo.js";
import { extraerDocumentoCompra } from "../services/ocr-gemini.js";
import { validarNIF, normalizarNIF, revisarAritmetica } from "../services/validacion.js";
import { buscarProveedor, sugerirArticulos } from "../services/matching.js";
import { calcularTotales } from "../services/totales.js";
import { siguienteCodigoArticulo } from "../services/codigoArticulo.js";
import { siguienteCodigoFicha } from "../services/codigoFicha.js";
import { buscarPorNif } from "../services/nifDuplicado.js";
import { contextoActual, conContexto, slugActual } from "../models/tenant.js";
import { contextoTrasSubida } from "../middleware/empresa.js";
import { uploadMemoria } from "../middleware/upload.js";
import { guardarArchivo, urlPublica } from "../services/storage.js";
import { ejercicioCerrado, errorEjercicioCerrado } from "./cierres.js";
import { moverStock } from "../services/stock.js";
import Empresa from "../models/Empresa.js";

// Normaliza las líneas de compra. Si la factura es en divisa extranjera,
// los precios llegan en `precioUnitarioDivisa` y se convierten a EUR con
// `tipoCambio`. Si no, `precioUnitario` ya está en EUR.
function normalizarLineas(body) {
  const divisa = body.divisa === "USD" ? "USD" : "EUR";
  const tipoCambio = Number(body.tipoCambio) || 1;
  const lineas = (Array.isArray(body.lineas) ? body.lineas : [])
    .filter((l) => String(l?.descripcion ?? "").trim() !== "")
    .map((l) => {
      const cantidad = Number(l.cantidad) || 0;
      const descuento = Number(l.descuento) || 0;
      const iva = Number(l.iva) || 0;
      if (divisa === "USD" && tipoCambio > 0) {
        const precioDivisa = Number(l.precioUnitarioDivisa ?? l.precioUnitario) || 0;
        const precioEur = Math.round(precioDivisa * tipoCambio * 100) / 100;
        return {
          descripcion: String(l.descripcion).trim(),
          ...(l.detalle ? { detalle: String(l.detalle).trim() } : {}),
          cantidad,
          precioUnitario: precioEur,
          precioUnitarioDivisa: precioDivisa,
          descuento,
          iva,
          ...(l.articulo ? { articulo: l.articulo } : {}),
        };
      }
      return {
        descripcion: String(l.descripcion).trim(),
        ...(l.detalle ? { detalle: String(l.detalle).trim() } : {}),
        cantidad,
        precioUnitario: Number(l.precioUnitario) || 0,
        descuento,
        iva,
        ...(l.articulo ? { articulo: l.articulo } : {}),
      };
    });
  return { divisa, tipoCambio, lineas };
}

// Totales en la divisa original para mostrar al usuario.
function calcularTotalesDivisa(lineas) {
  let base = 0;
  let iva = 0;
  for (const l of lineas) {
    const bruto = (l.cantidad ?? 0) * (l.precioUnitarioDivisa ?? 0);
    const b = bruto * (1 - (l.descuento ?? 0) / 100);
    base += b;
    iva += (b * (l.iva ?? 0)) / 100;
  }
  base = Math.round(base * 100) / 100;
  iva = Math.round(iva * 100) / 100;
  return { base, iva, total: Math.round((base + iva) * 100) / 100 };
}

const router = Router();

const subida = uploadMemoria;

// Un mismo proveedor no puede tener dos facturas con el mismo número: es la
// forma más segura de cazar un alta repetida (manual o importada por OCR).
// La comparación ignora mayúsculas/minúsculas y espacios de más, y también
// las confusiones clásicas O↔0 e I↔1 (un número tecleado a mano puede
// llevar una O donde el PDF pone un cero: a la vista son idénticas).
function claveNumero(numero) {
  return String(numero ?? "")
    .trim()
    .toUpperCase()
    .replace(/O/g, "0")
    .replace(/I/g, "1");
}

async function facturaDuplicada(proveedorId, numero, excluirId) {
  const n = String(numero ?? "").trim();
  if (!proveedorId || !n) return null;
  const clave = claveNumero(n);
  const filtro = {
    proveedor: proveedorId,
    estado: { $ne: "rechazada" },
    numeroFacturaProveedor: { $ne: null },
  };
  if (excluirId) filtro._id = { $ne: excluirId };
  const candidatas = await FacturaCompra.find(filtro).select("numeroFacturaProveedor").lean();
  for (const c of candidatas) {
    if (claveNumero(c.numeroFacturaProveedor) === clave) {
      return FacturaCompra.findById(c._id).populate("proveedor", "nombre");
    }
  }
  return null;
}

function mensajeDuplicada(dup, numero) {
  const fecha = dup.fechaExpedicion ?? dup.createdAt;
  const cuando = fecha ? new Date(fecha).toLocaleDateString("es-ES") : "fecha desconocida";
  return `Ya existe una factura de ${dup.proveedor?.nombre ?? "ese proveedor"} con el número ${dup.numeroFacturaProveedor ?? numero} (del ${cuando}). No se puede dar de alta dos veces: si la acabas de importar, la tienes pendiente en Revisión OCR.`;
}

// Tipo de cambio USD→EUR del Banco Central Europeo (api.frankfurter.app
// publica exactamente esos datos, sin clave). Con caché en memoria por día.
const cacheTiposCambio = new Map();
async function tipoCambioUsdEur(fechaIso) {
  const clave = fechaIso || "latest";
  if (cacheTiposCambio.has(clave)) return cacheTiposCambio.get(clave);
  const pedir = async (fecha) => {
    const r = await fetch(`https://api.frankfurter.app/${fecha}?from=USD&to=EUR`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    const tc = Number((await r.json())?.rates?.EUR);
    return tc > 0 ? Math.round(tc * 10000) / 10000 : null;
  };
  let valor = null;
  try {
    valor = await pedir(clave);
    if (valor == null && fechaIso) valor = await pedir("latest");
  } catch {
    valor = null;
  }
  cacheTiposCambio.set(clave, valor);
  return valor;
}

// Añade pagado acumulado y estado de pago derivados (no persistidos).
function conPagos(f) {
  const obj = f.toObject ? f.toObject() : f;
  return { ...obj, pagado: f.pagado(), estadoPago: f.estadoPago() };
}

// La factura del PROVEEDOR es la verdad: si su programa redondeó distinto,
// el total del papel puede diferir unos céntimos del calculado. Se guarda
// como ajusteRedondeo (total = base + IVA + ajuste − retención). Más de
// 0,50 € de diferencia ya no es un redondeo: es un error en las líneas.
const MAX_AJUSTE_REDONDEO = 0.5;

// Normaliza la retención de IRPF que llega del formulario/OCR: si solo
// viene el porcentaje, calcula el importe sobre la base imponible. Si no
// hay retención devuelve undefined.
function normalizarRetencion(body, baseImponible) {
  const r = body?.retencionIrpf;
  if (!r) return undefined;
  const porcentaje = Number(r.porcentaje) || 0;
  if (porcentaje <= 0) return undefined;
  const importe =
    Number(r.importe) > 0
      ? Math.abs(Number(r.importe))
      : Math.round(baseImponible * porcentaje) / 100;
  return { porcentaje, importe, modelo: r.modelo === "115" ? "115" : "111" };
}

// Devuelve null si se aplicó bien, o el mensaje de error si la diferencia
// es demasiado grande. Espera los totales ya calculados en `fc`.
function aplicarTotalReal(fc, totalReal) {
  // El total a pagar al proveedor descuenta la retención de IRPF.
  const calculado = Math.round(((fc.baseImponible ?? 0) + (fc.cuotaIva ?? 0) - (fc.retencionIrpf?.importe ?? 0)) * 100) / 100;
  const diff = Math.round((totalReal - calculado) * 100) / 100;
  if (Math.abs(diff) < 0.005) {
    fc.ajusteRedondeo = 0;
    fc.total = calculado;
    return null;
  }
  if (Math.abs(diff) > MAX_AJUSTE_REDONDEO) {
    return `El total indicado difiere en ${diff.toFixed(2)} € del calculado (${calculado.toFixed(2)} €). Solo se puede ajustar unos céntimos por redondeo: revisa las líneas.`;
  }
  fc.ajusteRedondeo = diff;
  fc.total = Math.round((calculado + diff) * 100) / 100;
  return null;
}

router.get("/", async (req, res, next) => {
  try {
    const filtro = req.query.estado ? { estado: req.query.estado } : {};
    const lista = await FacturaCompra.find(filtro)
      .populate("proveedor", "nombre nif")
      .populate("albaranes", "numero numeroAlbaran")
      .sort({ fechaExpedicion: -1, createdAt: -1 })
      .limit(200);
    let resultado = lista.map(conPagos);
    if (req.query.pendientesPago === "1") {
      resultado = resultado.filter((f) => f.estado === "validada" && f.estadoPago !== "pagada");
    }
    res.json(resultado);
  } catch (err) {
    next(err);
  }
});

// Alta manual de factura de compra: nace pendiente de revisión, igual que
// las del OCR — toda compra pasa por validación humana antes de contabilizar.
router.post("/", async (req, res, next) => {
  try {
    const { proveedor, numeroFacturaProveedor, notas } = req.body;
    if (!proveedor) return res.status(400).json({ error: "El proveedor es obligatorio" });
    const dup = await facturaDuplicada(proveedor, numeroFacturaProveedor);
    if (dup) return res.status(409).json({ error: mensajeDuplicada(dup, String(numeroFacturaProveedor).trim()) });
    const { divisa, tipoCambio, lineas } = normalizarLineas(req.body);
    if (lineas.length === 0) return res.status(400).json({ error: "Añade al menos una línea" });

    const fecha = req.body.fechaExpedicion ?? req.body.fecha;
    const anoDoc = new Date(fecha ?? Date.now()).getFullYear();
    if (await ejercicioCerrado(anoDoc)) {
      return res.status(409).json({ error: errorEjercicioCerrado(anoDoc) });
    }
    const totales = calcularTotales(lineas);
    const totalesDivisa = divisa === "USD" ? calcularTotalesDivisa(lineas) : { ...totales };
    const retencionIrpf = normalizarRetencion(req.body, totales.baseImponible);
    const vencimiento = req.body.vencimiento ? new Date(req.body.vencimiento) : undefined;
    const factura = await FacturaCompra.create({
      proveedor,
      numeroFacturaProveedor: numeroFacturaProveedor || undefined,
      fechaExpedicion: fecha ? new Date(fecha) : new Date(),
      vencimiento,
      notas: notas || undefined,
      lineas,
      divisa,
      tipoCambio,
      totalDivisa: totalesDivisa.total,
      ...totales,
      retencionIrpf,
      estado: "pendiente_revision",
      origen: "manual",
      crearArticulos: req.body.crearArticulos !== false,
    });
    // Con retención, el total a pagar la descuenta (reaprovecha la misma
    // lógica del ajuste: total = base + IVA + ajuste − retención).
    if (retencionIrpf) {
      factura.total = Math.round((totales.total - retencionIrpf.importe) * 100) / 100;
      await factura.save();
    }
    if (req.body.totalReal !== undefined && req.body.totalReal !== null && req.body.totalReal !== "") {
      const errorAjuste = aplicarTotalReal(factura, Number(req.body.totalReal));
      if (errorAjuste) return res.status(400).json({ error: errorAjuste });
      await factura.save();
    }
    res.status(201).json(await factura.populate("proveedor", "nombre nif"));
  } catch (err) {
    next(err);
  }
});

// Subida de documento (PDF o imagen) -> extracción Gemini -> validaciones
// -> matching -> borrador pendiente de revisión. Nada se contabiliza solo.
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

    // La empresa se guarda antes del OCR: esa espera puede volver con el
    // contexto de otra petición y las escrituras acabarían en otra base.
    const empresa = contextoActual();
    const extraccion = await extraerDocumentoCompra(req.file);

    return await conContexto(empresa, async () => {
      const avisos = [];
      const nifOcr = extraccion?.proveedor?.nif;
      if (!nifOcr) avisos.push("El documento no muestra NIF del proveedor");
      else if (!validarNIF(nifOcr)) avisos.push(`NIF "${nifOcr}" no supera el dígito de control`);
      avisos.push(...revisarAritmetica(extraccion.lineas ?? [], extraccion));
      const confianza = extraccion.confianza ?? 0;
      if (confianza < 0.75) avisos.push(`Confianza OCR baja (${Math.round(confianza * 100)}%)`);

      const proveedor = await buscarProveedor(extraccion.proveedor);

      // Factura ya dada de alta: no se crea un duplicado. El usuario puede
      // estar re-subiendo el mismo PDF sin darse cuenta.
      if (
        extraccion.tipoDocumento !== "albaran" &&
        proveedor?._id &&
        String(extraccion.numeroDocumento ?? "").trim()
      ) {
        const dup = await facturaDuplicada(proveedor._id, extraccion.numeroDocumento);
        if (dup) {
          return res
            .status(409)
            .json({ error: mensajeDuplicada(dup, String(extraccion.numeroDocumento).trim()) });
        }
      }

      // Moneda del documento: si es en dólares, se buscan los importes en
      // dólares y se convierten a euros con el tipo de cambio del BCE del
      // día de la factura (el usuario lo revisa antes de validar).
      const divisaDoc = extraccion.divisa === "USD" ? "USD" : "EUR";
      let tipoCambio = 1;
      if (divisaDoc === "USD") {
        const tc = await tipoCambioUsdEur(extraccion.fecha);
        tipoCambio = tc ?? 1;
        avisos.push(
          tc
            ? `Factura en dólares: cambio 1 USD = ${tc.toFixed(4)} € (BCE del ${extraccion.fecha ?? "último día"}). Revísalo antes de validar.`
            : "Factura en dólares: no se ha podido obtener el tipo de cambio del BCE. Se ha puesto a 1 — corrígelo antes de validar."
        );
      } else if (extraccion.divisa === "OTRA") {
        avisos.push(
          "El documento parece estar en una moneda que no es euro ni dólar: los importes se han guardado tal cual; revísalos antes de validar."
        );
      }

      const slug = slugActual();
      const nombreFichero = `${Date.now()}-${req.file.originalname.replace(/[^\w.\-]+/g, "_")}`;
      const remoto = `uploads/${slug}/documentos/${nombreFichero}`;
      await guardarArchivo(remoto, req.file.buffer, req.file.mimetype || "application/octet-stream");
      const ficheroUrl = urlPublica(remoto);

      // El esquema de líneas compartido usa `tipo` para mano_obra/material
      // (taller): el tipo articulo/servicio del OCR se conserva en
      // datosExtraidos (lo usan la revisión y el alta automática de artículos)
      // pero no se guarda en la línea del documento.
      const lineasDoc = (extraccion.lineas ?? []).map(({ tipo, ...l }) => l);

      if (extraccion.tipoDocumento === "albaran") {
        const albaran = await AlbaranCompra.create({
          proveedor: proveedor?._id ?? null,
          numeroAlbaran: extraccion.numeroDocumento ?? null,
          fecha: extraccion.fecha ? new Date(extraccion.fecha) : null,
          lineas: lineasDoc,
          ocr: { confianza, ficheroUrl, datosExtraidos: { ...extraccion, avisos } },
        });
        // Entrada de stock de la mercancía recibida (líneas enlazadas a artículos).
        await moverStock(lineasDoc, +1);
        return res.status(201).json({
          tipo: "albaran",
          documento: await albaran.populate("proveedor", "nombre nif"),
        });
      }

      // Un ticket de restaurante, gasolinera u hotel no es mercancía: las
      // líneas no deben acabar dadas de alta como artículos de venta.
      if (extraccion.esGasto) {
        avisos.push(
          "Parece un gasto (restaurante, combustible, hotel...): las líneas no se darán de alta como artículos. Para llevarlo con categoría usa Compras → Gastos → Importar ticket."
        );
      }
      const sugerenciasLineas = extraccion.esGasto
        ? (extraccion.lineas ?? []).map(() => ({ articuloId: null, crear: false }))
        : await sugerirArticulos(proveedor?._id, extraccion.lineas ?? []);
      // Si el total del papel no cuadra con base + IVA − retención por unos
      // céntimos (el proveedor redondeó distinto), se anota como ajuste.
      // La retención que la IA leyó se guarda ya en la factura: el total a
      // pagar al proveedor la descuenta.
      // En dólares: las líneas guardan el precio en USD (precioUnitarioDivisa)
      // y el convertido a euros; los totales del documento son los EUR.
      const lineasFactura =
        divisaDoc === "USD"
          ? lineasDoc.map((l) => ({
              ...l,
              precioUnitarioDivisa: Number(l.precioUnitario) || 0,
              precioUnitario: Math.round((Number(l.precioUnitario) || 0) * tipoCambio * 100) / 100,
            }))
          : lineasDoc;
      const totalesDoc =
        divisaDoc === "USD"
          ? calcularTotales(lineasFactura)
          : {
              baseImponible: extraccion.baseImponible ?? 0,
              cuotaIva: extraccion.cuotaIva ?? 0,
              total: extraccion.total ?? 0,
            };
      const factorRet = divisaDoc === "USD" ? tipoCambio : 1;
      const retPorc = Number(extraccion.retencionPorcentaje) || 0;
      const retImp = Number(extraccion.retencionImporte) || 0;
      const retencionIrpf =
        retPorc > 0 || retImp > 0
          ? {
              porcentaje: retPorc,
              // Si la IA leyó el porcentaje pero no el importe, se calcula
              // sobre la base imponible (céntimos redondeados), en euros.
              importe:
                Math.abs(retImp) > 0
                  ? Math.round(Math.abs(retImp) * factorRet * 100) / 100
                  : Math.round((extraccion.baseImponible ?? 0) * factorRet * retPorc) / 100,
              modelo: extraccion.esArrendamiento ? "115" : "111",
            }
          : undefined;
      const ajusteOcr =
        Math.round(
          ((extraccion.total ?? 0) * factorRet - totalesDoc.baseImponible - totalesDoc.cuotaIva + (retencionIrpf?.importe ?? 0)) * 100
        ) / 100;
      if (retencionIrpf && !(extraccion._ocr?.avisos ?? []).some((a) => a.includes("IRPF"))) {
        avisos.push(
          `Retención de IRPF del ${retencionIrpf.porcentaje} % (${retencionIrpf.importe.toFixed(2)} €): el total a pagar es base + IVA − retención`
        );
      }
      const factura = await FacturaCompra.create({
        proveedor: proveedor?._id ?? null,
        numeroFacturaProveedor: extraccion.numeroDocumento ?? null,
        fechaExpedicion: extraccion.fecha ? new Date(extraccion.fecha) : null,
        vencimiento: extraccion.fechaVencimiento ? new Date(extraccion.fechaVencimiento) : undefined,
        lineas: lineasFactura,
        baseImponible: totalesDoc.baseImponible,
        cuotaIva: totalesDoc.cuotaIva,
        total: totalesDoc.total,
        ...(divisaDoc === "USD"
          ? { divisa: "USD", tipoCambio, totalDivisa: extraccion.total ?? calcularTotalesDivisa(lineasFactura).total }
          : {}),
        ajusteRedondeo: Math.abs(ajusteOcr) <= MAX_AJUSTE_REDONDEO ? ajusteOcr : 0,
        retencionIrpf,
        estado: "pendiente_revision",
        origen: "ocr",
        ocr: {
          confianza,
          ficheroUrl,
          datosExtraidos: {
            ...extraccion,
            avisos,
            sugerenciasLineas,
            proveedorDetectado: proveedor ? "existente" : "nuevo",
          },
        },
      });

      res.status(201).json({
        tipo: "factura",
        documento: await factura.populate("proveedor", "nombre nif"),
      });
    });
  } catch (err) {
    if (
      err.message?.includes("GEMINI_API_KEY") ||
      err.message?.includes("servicio de OCR")
    ) {
      return res.status(503).json({ error: err.message });
    }
    next(err);
  }
});

// Corregir una factura: proveedor, nº del proveedor, fecha, notas y líneas.
// En "pendiente_revision" es la verificación del OCR; en "validada" sirve
// para corregir errores (duplicados, proveedor equivocado...). Los totales
// se recalculan de las líneas y, si cambian las líneas de una validada,
// el stock se ajusta revirtiendo el movimiento original.
router.put("/:id", async (req, res, next) => {
  try {
    const fc = await FacturaCompra.findById(req.params.id);
    if (!fc) return res.status(404).json({ error: "Factura no encontrada" });
    if (fc.estado === "rechazada") {
      return res.status(409).json({ error: "La factura está rechazada" });
    }
    const anoEdit = new Date(fc.fechaExpedicion ?? Date.now()).getFullYear();
    if (await ejercicioCerrado(anoEdit)) {
      return res.status(409).json({ error: errorEjercicioCerrado(anoEdit) });
    }

    const { proveedor, numeroFacturaProveedor, notas } = req.body;
    // Si la corrección cambia el proveedor o el número, se comprueba que no
    // choque con otra factura ya dada de alta (duplicado).
    const provFinal = proveedor !== undefined ? proveedor || null : fc.proveedor;
    const numFinal =
      numeroFacturaProveedor !== undefined
        ? String(numeroFacturaProveedor ?? "").trim()
        : String(fc.numeroFacturaProveedor ?? "").trim();
    const dup = await facturaDuplicada(provFinal, numFinal, fc._id);
    if (dup) return res.status(409).json({ error: mensajeDuplicada(dup, numFinal) });
    if (proveedor !== undefined) fc.proveedor = proveedor || null;
    if (numeroFacturaProveedor !== undefined) {
      fc.numeroFacturaProveedor = numeroFacturaProveedor || undefined;
    }
    const fecha = req.body.fechaExpedicion ?? req.body.fecha;
    if (fecha !== undefined) fc.fechaExpedicion = fecha ? new Date(fecha) : fc.fechaExpedicion;
    // Vencimiento del pago: se puede poner, cambiar o quitar (vacío = borrar).
    if (req.body.vencimiento !== undefined) {
      fc.vencimiento = req.body.vencimiento ? new Date(req.body.vencimiento) : null;
    }
    if (notas !== undefined) fc.notas = notas || undefined;
    if (req.body.crearArticulos !== undefined) {
      fc.crearArticulos = req.body.crearArticulos !== false;
    }
    if (Array.isArray(req.body.lineas)) {
      const { divisa: divisaLineas, tipoCambio: tcLineas, lineas } = normalizarLineas(req.body);
      if (lineas.length === 0) {
        return res.status(400).json({ error: "La factura necesita al menos una línea" });
      }
      if (fc.estado === "validada" && (fc.pagos ?? []).length > 0) {
        return res.status(409).json({
          error: "La factura tiene pagos registrados: cambiar las líneas descuadraría los cobros. Corrige solo proveedor, número o fecha, o borra la factura.",
        });
      }
      if (fc.estado === "validada" && !fc.albaranes?.length) {
        // El stock entró con esta factura: se revierte lo anterior y se
        // aplica lo nuevo. Si vino de albaranes, el stock lo mueven ellos.
        await moverStock(fc.lineas, -1);
        await moverStock(lineas, +1);
      }
      fc.lineas = lineas;
      fc.divisa = divisaLineas;
      fc.tipoCambio = tcLineas;
      Object.assign(fc, calcularTotales(lineas));
      fc.totalDivisa = divisaLineas === "USD" ? calcularTotalesDivisa(lineas).total : fc.total;
      fc.ajusteRedondeo = 0;
    } else {
      // Si no se editan líneas pero sí la divisa o el tipo de cambio,
      // recalculamos el total en divisa con los datos actuales.
      if (req.body.divisa !== undefined || req.body.tipoCambio !== undefined) {
        const divisaNueva = req.body.divisa === "USD" ? "USD" : req.body.divisa ?? fc.divisa;
        const tcNuevo = Number(req.body.tipoCambio) || fc.tipoCambio || 1;
        fc.divisa = divisaNueva;
        fc.tipoCambio = tcNuevo;
        fc.totalDivisa = divisaNueva === "USD" ? calcularTotalesDivisa(fc.lineas).total : fc.total;
      }
    }
    // Retención de IRPF: se puede poner, cambiar o quitar (porcentaje 0).
    if (req.body.retencionIrpf !== undefined) {
      fc.retencionIrpf = normalizarRetencion(req.body, fc.baseImponible ?? 0);
    }
    // Con retención y sin totalReal explícito, el total a pagar la
    // descuenta (total = base + IVA + ajuste − retención).
    if (fc.retencionIrpf?.importe > 0) {
      const sinRet = Math.round(((fc.baseImponible ?? 0) + (fc.cuotaIva ?? 0) + (fc.ajusteRedondeo ?? 0)) * 100) / 100;
      fc.total = Math.round((sinRet - fc.retencionIrpf.importe) * 100) / 100;
    } else if (req.body.retencionIrpf !== undefined && !Array.isArray(req.body.lineas)) {
      // Al quitar la retención (porcentaje 0) el total vuelve a base + IVA + ajuste.
      fc.total = Math.round(((fc.baseImponible ?? 0) + (fc.cuotaIva ?? 0) + (fc.ajusteRedondeo ?? 0)) * 100) / 100;
    }
    if (req.body.totalReal !== undefined && req.body.totalReal !== null && req.body.totalReal !== "") {
      const errorAjuste = aplicarTotalReal(fc, Number(req.body.totalReal));
      if (errorAjuste) return res.status(400).json({ error: errorAjuste });
    }
    await fc.save();
    res.json(
      await fc.populate([
        { path: "proveedor", select: "nombre nif" },
        { path: "albaranes", select: "numero numeroAlbaran" },
      ])
    );
  } catch (err) {
    next(err);
  }
});

// Validar: crea el proveedor y los artículos/servicios pendientes y
// marca la factura como validada. El usuario siempre confirma.
router.post("/:id/validar", async (req, res, next) => {
  try {
    const fc = await FacturaCompra.findById(req.params.id);
    if (!fc) return res.status(404).json({ error: "Factura no encontrada" });
    if (fc.estado !== "pendiente_revision") {
      return res.status(409).json({ error: `La factura ya está ${fc.estado}` });
    }
    const anoVal = new Date(fc.fechaExpedicion ?? Date.now()).getFullYear();
    if (await ejercicioCerrado(anoVal)) {
      return res.status(409).json({ error: errorEjercicioCerrado(anoVal) });
    }

    const extra = fc.ocr?.datosExtraidos ?? {};

    if (!fc.proveedor && extra.proveedor?.nombre) {
      // Antes de dar de alta un proveedor nuevo se busca otra vez (esta vez
      // estricto): mismo NIF o mismo nombre exacto. Así dos facturas del
      // mismo emisor nunca crean dos fichas aunque el matching difuso no
      // lo hubiera reconocido al subir el documento.
      const nifExtra = extra.proveedor.nif ? normalizarNIF(extra.proveedor.nif) : null;
      let existente = nifExtra ? await buscarPorNif(Proveedor, nifExtra, null) : null;
      if (!existente) {
        const nombreEscapado = extra.proveedor.nombre.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        existente = await Proveedor.findOne({
          nombre: { $regex: `^${nombreEscapado}$`, $options: "i" },
        });
      }
      if (existente) {
        // La ficha ya existe: se vincula y se anota la variante de nombre.
        fc.proveedor = existente._id;
        if (extra.proveedor.nombre.toLowerCase() !== existente.nombre.toLowerCase()) {
          await Proveedor.findByIdAndUpdate(existente._id, {
            $addToSet: { alias: extra.proveedor.nombre },
          });
        }
      } else {
        const nuevo = await Proveedor.create({
          codigo: await siguienteCodigoFicha(Proveedor),
          nombre: extra.proveedor.nombre,
          nif: nifExtra ?? undefined,
          alias: [extra.proveedor.nombre],
          email: extra.proveedor.email,
          telefono: extra.proveedor.telefono,
        });
        fc.proveedor = nuevo._id;
      }
    }

    const sugerencias = extra.sugerenciasLineas ?? [];
    // Margen configurado en Ajustes → Configuración: los artículos nuevos
    // nacen ya con precio de venta = coste × (1 + margen/100). Si la
    // familia tiene margen propio, manda sobre el general.
    const empresaCfg = await Empresa.findOne().select("compras").lean();
    const margenGeneral = Number(empresaCfg?.compras?.margenVentaPct) || 0;
    const margenesFamilia = empresaCfg?.compras?.margenesPorFamilia ?? [];
    const margenParaFamilia = (familia) => {
      const buscada = String(familia ?? "").trim().toLowerCase();
      if (!buscada) return margenGeneral;
      const propia = margenesFamilia.find(
        (m) => String(m.familia).trim().toLowerCase() === buscada
      );
      return propia ? propia.margenPct : margenGeneral;
    };
    for (let i = 0; i < fc.lineas.length; i++) {
      // esGasto (restaurante, gasolinera...): jamás se crean artículos de
      // estas líneas, aunque la sugerencia dijera lo contrario.
      if (extra.esGasto) continue;
      // El usuario eligió no dar de alta artículos con esta factura: no se
      // crean nuevos (pero sí se enlazan los que ya existían en el catálogo,
      // para que el stock y el histórico de compras sigan funcionando).
      if (
        fc.crearArticulos !== false &&
        sugerencias[i]?.crear !== false &&
        sugerencias[i]?.articuloId == null
      ) {
        const l = fc.lineas[i];
        const tipo = extra.lineas?.[i]?.tipo === "servicio" ? "servicio" : "articulo";
        const familia = String(extra.lineas?.[i]?.familia ?? "").trim().toLowerCase();
        const margenPct = margenParaFamilia(familia);
        const creado = await Articulo.create({
          descripcion: l.descripcion,
          tipo,
          codigo: await siguienteCodigoArticulo(),
          familia: familia || undefined,
          precioCompra: l.precioUnitario,
          precioVenta: Math.round(l.precioUnitario * (1 + margenPct / 100) * 100) / 100,
          iva: l.iva,
          proveedor: fc.proveedor ?? undefined,
          origen: "ocr",
        });
        // La línea queda enlazada con el artículo recién creado: desde ese
        // momento el stock y el histórico de compras lo siguen.
        fc.lineas[i].articulo = creado._id;
      } else if (sugerencias[i]?.articuloId != null && !fc.lineas[i].articulo) {
        fc.lineas[i].articulo = sugerencias[i].articuloId;
      }
    }

    fc.estado = "validada";
    await fc.save();

    // Entrada de stock al validar la compra. Si la factura nació de albaranes
    // (pasar-a-factura), el stock ya entró con esos albaranes: no se duplica.
    if (!fc.albaranes?.length) {
      await moverStock(fc.lineas, +1);
    }
    // TODO: cruce con albaranes pendientes de facturar del mismo proveedor
    res.json(fc);
  } catch (err) {
    next(err);
  }
});

router.post("/:id/rechazar", async (req, res, next) => {
  try {
    const fc = await FacturaCompra.findByIdAndUpdate(
      req.params.id,
      { estado: "rechazada" },
      { new: true }
    );
    if (!fc) return res.status(404).json({ error: "Factura no encontrada" });
    res.json(fc);
  } catch (err) {
    next(err);
  }
});

// Conciliación: sincroniza los albaranes vinculados a la factura.
// Los añadidos pasan a "facturado"; los quitados vuelven a "confirmado".
router.post("/:id/conciliar", async (req, res, next) => {
  try {
    const fc = await FacturaCompra.findById(req.params.id);
    if (!fc) return res.status(404).json({ error: "Factura no encontrada" });
    if (fc.estado === "rechazada") {
      return res.status(409).json({ error: "La factura está rechazada" });
    }

    const nuevos = (Array.isArray(req.body.albaranIds) ? req.body.albaranIds : []).map(String);
    const actuales = (fc.albaranes ?? []).map(String);

    const docs = await AlbaranCompra.find({ _id: { $in: nuevos } });
    if (docs.length !== nuevos.length) {
      return res.status(404).json({ error: "Algún albarán no existe" });
    }
    for (const a of docs) {
      const nombre = a.numero ?? a.numeroAlbaran ?? a._id;
      if (fc.proveedor && String(a.proveedor) !== String(fc.proveedor)) {
        return res.status(409).json({ error: `El albarán ${nombre} es de otro proveedor` });
      }
      if (a.estado === "facturado" && String(a.facturaCompra) !== String(fc._id)) {
        return res.status(409).json({ error: `El albarán ${nombre} ya está conciliado en otra factura` });
      }
    }

    const quitados = actuales.filter((id) => !nuevos.includes(id));
    if (quitados.length > 0) {
      await AlbaranCompra.updateMany(
        { _id: { $in: quitados } },
        { estado: "confirmado", $unset: { facturaCompra: "" } }
      );
    }
    if (nuevos.length > 0) {
      await AlbaranCompra.updateMany(
        { _id: { $in: nuevos } },
        { estado: "facturado", facturaCompra: fc._id }
      );
    }

    fc.albaranes = nuevos;
    await fc.save();
    res.json(
      await fc.populate([
        { path: "proveedor", select: "nombre nif" },
        { path: "albaranes", select: "numero numeroAlbaran" },
      ])
    );
  } catch (err) {
    next(err);
  }
});

// Registra un pago (total o parcial) de una factura de compra validada.
// $push atómico: dos pagos simultáneos no se pisan entre sí.
router.post("/:id/pagos", async (req, res, next) => {
  try {
    const { importe, fecha, metodo, nota } = req.body;
    if (!(importe > 0)) return res.status(400).json({ error: "importe debe ser mayor que cero" });
    const factura = await FacturaCompra.findOneAndUpdate(
      { _id: req.params.id, estado: "validada" },
      { $push: { pagos: { importe, fecha: fecha ? new Date(fecha) : new Date(), metodo, nota } } },
      { new: true }
    );
    if (!factura) {
      const existe = await FacturaCompra.findById(req.params.id).lean();
      if (!existe) return res.status(404).json({ error: "Factura no encontrada" });
      return res.status(409).json({ error: "Solo se pagan facturas validadas" });
    }
    res.json(conPagos(await factura.populate("proveedor", "nombre nif")));
  } catch (err) {
    next(err);
  }
});

// Borrar: revierte la entrada de stock (si la movió esta factura) y libera
// los albaranes conciliados. Las facturas de compra no son VeriFactu: un
// duplicado o un error se puede eliminar sin más trámite.
router.delete("/:id", async (req, res, next) => {
  try {
    const fc = await FacturaCompra.findById(req.params.id);
    if (!fc) return res.status(404).json({ error: "Factura no encontrada" });
    const anoDel = new Date(fc.fechaExpedicion ?? Date.now()).getFullYear();
    if (await ejercicioCerrado(anoDel)) {
      return res.status(409).json({ error: errorEjercicioCerrado(anoDel) });
    }
    if (fc.trabajoCarpinteria) return res.status(409).json({ error: "La factura está vinculada a un trabajo de carpintería. Desvincúlala primero desde ese trabajo." });
    if (fc.estado === "validada" && !fc.albaranes?.length) {
      // El stock entró con esta factura: se devuelve. Si vino de albaranes,
      // el stock es de los albaranes y no hay que tocarlo.
      await moverStock(fc.lineas, -1);
    }
    if (fc.albaranes?.length > 0) {
      await AlbaranCompra.updateMany(
        { _id: { $in: fc.albaranes } },
        { estado: "confirmado", $unset: { facturaCompra: "" } }
      );
    }
    if (fc.trabajoCarpinteria) return res.status(409).json({ error: "La factura está vinculada a un trabajo de carpintería. Desvincúlala primero desde ese trabajo." });
    await fc.deleteOne();
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
