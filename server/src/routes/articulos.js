import { Router as ExpressRouter } from "express";
import multer from "multer";
import Articulo from "../models/Articulo.js";
import FacturaCompra from "../models/FacturaCompra.js";
import AlbaranCompra from "../models/AlbaranCompra.js";
import PedidoCompra from "../models/PedidoCompra.js";
import PresupuestoCompra from "../models/PresupuestoCompra.js";
import { normalizarNombre } from "../services/matching.js";
import { siguienteCodigoArticulo } from "../services/codigoArticulo.js";
import { guardarArchivo, urlPublica } from "../services/storage.js";
import { slugActual } from "../models/tenant.js";
import { contextoTrasSubida } from "../middleware/empresa.js";
import { escaparRegex } from "../utils/regex.js";

const router = ExpressRouter();

const subidaImagen = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
});

// Trazabilidad: en qué documentos de compra aparece cada artículo,
// casando por descripción normalizada (las líneas no guardan el id del artículo).
async function origenDocumentos() {
  const [deFacturas, deAlbaranes, dePedidos, dePresupuestos] = await Promise.all([
    FacturaCompra.aggregate([
      { $unwind: "$lineas" },
      { $group: { _id: "$lineas.descripcion", docs: { $addToSet: "$numeroFacturaProveedor" } } },
    ]),
    AlbaranCompra.aggregate([
      { $unwind: "$lineas" },
      { $group: { _id: "$lineas.descripcion", docs: { $addToSet: { $ifNull: ["$numero", "$numeroAlbaran"] } } } },
    ]),
    PedidoCompra.aggregate([
      { $unwind: "$lineas" },
      { $group: { _id: "$lineas.descripcion", docs: { $addToSet: "$numero" } } },
    ]),
    PresupuestoCompra.aggregate([
      { $unwind: "$lineas" },
      { $group: { _id: "$lineas.descripcion", docs: { $addToSet: "$numero" } } },
    ]),
  ]);

  const mapa = new Map();
  for (const grupo of [...deFacturas, ...deAlbaranes, ...dePedidos, ...dePresupuestos]) {
    const clave = normalizarNombre(grupo._id);
    if (!clave) continue;
    const actual = mapa.get(clave) ?? [];
    mapa.set(clave, [...new Set([...actual, ...grupo.docs.filter(Boolean)])]);
  }
  return mapa;
}

const CAMPOS = [
  "tipo", "codigo", "descripcion", "detalle", "unidad",
  "precioCompra", "precioVenta", "iva", "proveedor",
  "referenciaProveedor", "codigoBarras", "familia", "imagen",
  "stock", "stockMinimo",
];

// Subida de imagen de artículo o familia del TPV. Devuelve la ruta pública.
router.post("/imagen", [subidaImagen.single("imagen"), contextoTrasSubida], async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No se ha recibido ninguna imagen" });
    if (!req.file.mimetype.startsWith("image/")) {
      return res.status(400).json({ error: "El archivo debe ser una imagen" });
    }
    const ext = req.file.mimetype === "image/png" ? ".png"
      : req.file.mimetype === "image/webp" ? ".webp" : ".jpg";
    const archivo = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`;
    const remoto = `uploads/${slugActual()}/tpv/${archivo}`;
    await guardarArchivo(remoto, req.file.buffer, req.file.mimetype);
    res.status(201).json({ ruta: urlPublica(remoto) });
  } catch (err) {
    next(err);
  }
});

function limpiar(body) {
  const datos = {};
  for (const c of CAMPOS) {
    if (body[c] !== undefined) datos[c] = body[c] === "" ? undefined : body[c];
  }
  return datos;
}

const letrasBusqueda = {
  a: "aáàäâã", e: "eéèëê", i: "iíìïî", o: "oóòöôõ", u: "uúùüû", n: "nñ",
};
const camposBusqueda = ["descripcion", "codigo", "referenciaProveedor", "codigoBarras"];

router.get("/buscar", async (req, res, next) => {
  try {
    const texto = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (texto.length > 240) return res.json({ articulos: [], hayMas: false });
    const pagina = Number(req.query.pagina ?? 1);
    if (!Number.isSafeInteger(pagina) || pagina < 1 || pagina > 10000) {
      return res.status(400).json({ error: "Página no válida" });
    }
    const terminos = [...new Set(texto.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").split(/\s+/).filter(Boolean))];
    const condiciones = terminos.map((termino) => {
      const patron = [...termino].map((letra) => letrasBusqueda[letra]
        ? `[${letrasBusqueda[letra]}]\\p{M}*`
        : escaparRegex(letra)).join("");
      return { $or: camposBusqueda.map((campo) => ({ [campo]: { $regex: patron, $options: "i" } })) };
    });
    const porPagina = 30;
    const lista = await Articulo.find(condiciones.length ? { $and: condiciones } : {})
      .select("descripcion codigo referenciaProveedor codigoBarras precioCompra precioVenta iva")
      .sort({ descripcion: 1, _id: 1 })
      .skip((pagina - 1) * porPagina)
      .limit(porPagina + 1)
      .lean();
    res.json({ articulos: lista.slice(0, porPagina), hayMas: lista.length > porPagina && pagina < 10000 });
  } catch (err) {
    next(err);
  }
});

router.get("/", async (req, res, next) => {
  try {
    const q = (req.query.q ?? "").trim();
    const qEscapado = escaparRegex(q);
    const filtro = q
      ? {
          $or: [
            { descripcion: { $regex: qEscapado, $options: "i" } },
            { codigo: { $regex: qEscapado, $options: "i" } },
            { referenciaProveedor: { $regex: qEscapado, $options: "i" } },
            { codigoBarras: { $regex: qEscapado, $options: "i" } },
          ],
        }
      : {};
    const [lista, origenes] = await Promise.all([
      Articulo.find(filtro).populate("proveedor", "nombre").sort({ descripcion: 1 }).limit(300),
      origenDocumentos(),
    ]);
    res.json(
      lista.map((a) => ({
        ...a.toObject(),
        origenDocumentos: (origenes.get(normalizarNombre(a.descripcion)) ?? []).slice(0, 3),
      }))
    );
  } catch (err) {
    next(err);
  }
});

router.post("/", async (req, res, next) => {
  try {
    const { descripcion } = req.body;
    if (!descripcion) {
      return res.status(400).json({ error: "El nombre es obligatorio" });
    }
    const datos = limpiar(req.body);
    if (!datos.codigo) datos.codigo = await siguienteCodigoArticulo();
    const articulo = await Articulo.create({ ...datos, descripcion, origen: "manual" });
    res.status(201).json(articulo);
  } catch (err) {
    next(err);
  }
});

router.put("/:id", async (req, res, next) => {
  try {
    const datos = limpiar(req.body);
    delete datos.codigo; // el código propio no se cambia una vez asignado
    if (!datos.descripcion) delete datos.descripcion;
    const articulo = await Articulo.findByIdAndUpdate(req.params.id, datos, { new: true });
    if (!articulo) return res.status(404).json({ error: "Artículo no encontrado" });
    res.json(articulo);
  } catch (err) {
    next(err);
  }
});

router.delete("/:id", async (req, res, next) => {
  try {
    const articulo = await Articulo.findByIdAndDelete(req.params.id);
    if (!articulo) return res.status(404).json({ error: "Artículo no encontrado" });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
