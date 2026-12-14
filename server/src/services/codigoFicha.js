import Contador from "../models/Contador.js";

// Siguiente código de ficha libre para clientes/proveedores: el mayor código
// numérico existente + 1 (los códigos no numéricos se ignoran). Empieza en 1.
export async function siguienteCodigoFicha(Modelo) {
  const codigos = await Modelo.distinct("codigo");
  let max = 0;
  for (const c of codigos) {
    const n = parseInt(c, 10);
    if (Number.isFinite(n) && n > max) max = n;
  }
  if (Modelo.modelName === "Cliente") {
    await Contador.init();
    const clave = "codigoFicha:Cliente";
    try { await Contador.findOneAndUpdate({ clave }, { $max: { valor: max } }, { upsert: true }); }
    catch (error) { if (error.code !== 11000) throw error; }
    const contador = await Contador.findOneAndUpdate({ clave }, { $inc: { valor: 1 } }, { new: true });
    return String(contador.valor);
  }
  return String(max + 1);
}
