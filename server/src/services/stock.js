// Movimientos de stock derivados de documentos de venta.
// Las líneas que enlazan con un artículo (campo `articulo`) mueven su stock;
// las de texto libre no.
import Articulo from "../models/Articulo.js";

// signo -1 = salida (venta/entrega), +1 = entrada (devolución/anulación).
// Los servicios no son mercancía: nunca mueven stock.
export async function moverStock(lineas, signo, { estricto = false } = {}) {
  const ids = [...new Set(
    (lineas ?? [])
      .filter((l) => l.articulo && Number(l.cantidad) > 0)
      .map((l) => String(l.articulo))
  )];
  if (!ids.length) return;
  const catalogo = await Articulo.find({ _id: { $in: ids } }).select("tipo").lean();
  if (estricto && catalogo.length !== ids.length) throw new Error("No se encontraron todos los artículos necesarios para actualizar el stock");
  const esMercancia = new Set(
    catalogo.filter((a) => a.tipo !== "servicio").map((a) => String(a._id))
  );
  const movimientos = await Promise.allSettled(
    (lineas ?? [])
      .filter((l) => l.articulo && esMercancia.has(String(l.articulo)) && Number(l.cantidad) > 0)
      .map(async (l) => {
        const articulo = await Articulo.findByIdAndUpdate(l.articulo, { $inc: { stock: signo * Number(l.cantidad) } });
        if (estricto && !articulo) throw new Error("No se encontró un artículo al actualizar el stock");
      })
  );
  if (estricto && movimientos.some((movimiento) => movimiento.status === "rejected")) throw new Error("No se pudo confirmar la actualización completa del stock");
}
