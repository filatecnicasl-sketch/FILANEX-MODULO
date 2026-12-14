function importeLinea(cantidad, precio) {
  if (cantidad === null || cantidad === undefined || cantidad === "") return null;
  const unidades = Number(cantidad);
  if (!Number.isFinite(unidades) || unidades < 0) return null;
  if (unidades === 0) return 0;
  if (precio === null || precio === undefined || precio === "") return null;
  const coste = Number(precio);
  if (!Number.isFinite(coste) || coste < 0) return null;
  const total = unidades * coste;
  if (!Number.isFinite(total) || total > Number.MAX_SAFE_INTEGER / 100) return null;
  return Math.round((total + Number.EPSILON) * 100);
}

export function comprasContabilizadasTrabajo(datos) {
  const seleccion = new Set((datos?.comprasContabilizadas ?? []).map((compra) => `${compra.tipo}:${compra.id}`));
  return [
    ...(datos?.pedidosCompra ?? []).map((id) => ({ tipo: "pedido", id })),
    ...(datos?.albaranesCompra ?? []).map((id) => ({ tipo: "albaran", id })),
    ...(datos?.facturasCompra ?? []).map((id) => ({ tipo: "factura", id })),
  ].filter((compra) => seleccion.has(`${compra.tipo}:${compra.id}`));
}

export function calcularCostesCarpinteria(trabajo, presupuesto = null, compras = []) {
  const lineas = [...(trabajo.materiales || []), ...(trabajo.costes || [])];
  const calcular = (cantidad, precio) => {
    let centimos = 0;
    let pendientes = 0;
    for (const linea of lineas) {
      const valor = importeLinea(linea[cantidad], linea[precio]);
      if (valor === null) pendientes += 1;
      else centimos += valor;
    }
    return { totalConocido: centimos / 100, lineasPendientes: pendientes };
  };
  const previsto = calcular("cantidadPrevista", "costeUnitarioPrevisto");
  const real = calcular("cantidadReal", "costeUnitarioReal");
  const base = presupuesto?.baseImponible;
  const venta = base === null || base === undefined || base === "" ? null : Number(base);
  const ventaValida = Number.isFinite(venta) && venta >= 0 && venta <= Number.MAX_SAFE_INTEGER / 100 ? venta : null;
  const costesIntroducidos = real.totalConocido;
  const totalCompras = Math.round(compras.reduce((suma, compra) => suma + (Number(compra.baseImponible) || 0), 0) * 100) / 100;
  const posibleDuplicidad = compras.length > 0 && costesIntroducidos !== 0;
  const completo = Boolean(trabajo.costesRealesCompletos) && real.lineasPendientes === 0 && !posibleDuplicidad;
  real.costesIntroducidos = costesIntroducidos;
  real.totalConocido = posibleDuplicidad ? null : (Math.round(costesIntroducidos * 100) + Math.round(totalCompras * 100)) / 100;
  real.comprasVinculadas = totalCompras;
  real.posibleDuplicidad = posibleDuplicidad;
  return {
    previsto,
    real: { ...real, completo },
    ventaSinIva: ventaValida,
    resultadoSinIva: completo && ventaValida !== null
      ? (Math.round(ventaValida * 100) - Math.round(real.totalConocido * 100)) / 100
      : null,
  };
}
