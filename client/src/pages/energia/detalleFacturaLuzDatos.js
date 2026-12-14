export const resumen = [
  ["periodoDesde", "Desde", "fecha"], ["periodoHasta", "Hasta", "fecha"],
  ["diasPeriodo", "Días facturados", "días"], ["consumoPeriodo", "Consumo", "kWh"],
  ["importeTerminoPotencia", "Término de potencia", "€"], ["importeTerminoEnergia", "Término de energía", "€"],
  ["importeRed", "Coste de red eléctrica", "€"], ["importeReactiva", "Energía reactiva", "€"],
  ["importeExcesos", "Excesos de potencia", "€"], ["baseImpuestoElectricidad", "Base del impuesto eléctrico", "€"],
  ["porcentajeImpuestoElectricidad", "Tipo del impuesto eléctrico", "%"],
  ["importeImpuestoElectricidad", "Impuesto eléctrico", "€"], ["importeAlquiler", "Alquiler del equipo", "€"],
  ["baseImponible", "Base imponible", "€"], ["importeIva", "IVA", "€"], ["importeTotal", "Total de la factura", "€"],
];
const importe = ["importe", "Importe (€)", "€"];
const tramos = ["tramo", "Periodo", "texto"];
export const secciones = [
  ["potencia", "Término de potencia", [tramos, ["kw", "Potencia (kW)", "kW"], ["dias", "Días", "días"], ["precio", "Precio (€/kW·día)", ""], importe]],
  ["energia", "Término de energía", [tramos, ["kwh", "Consumo (kWh)", "kWh"], ["precio", "Precio (€/kWh)", ""], importe]],
  ["red", "Coste de red eléctrica desglosado", [tramos, ["kwh", "Consumo (kWh)", "kWh"], ["precio", "Precio (€/kWh)", ""], importe]],
  ["otros", "Otros cargos o descuentos", [["tramo", "Concepto", "texto"], importe]],
];
const convertir = (valor) => {
  if (valor == null || String(valor).trim() === "") return undefined;
  if (typeof valor !== "number" && !/^-?\d+(?:[.,]\d+)?$/.test(String(valor).trim())) {
    throw new Error("Revisa el desglose: introduce los números sin separador de miles.");
  }
  const numero = Number(String(valor).replace(",", "."));
  if (!Number.isFinite(numero)) throw new Error("Hay un número no válido en el desglose.");
  return numero;
};

export function prepararDetalleFactura(detalle) {
  const datos = {};
  for (const [campo, , unidad] of resumen) {
    const valor = unidad === "fecha" ? detalle[campo] || undefined : convertir(detalle[campo]);
    if (valor !== undefined) datos[campo] = valor;
  }
  if (datos.periodoDesde && datos.periodoHasta && datos.periodoDesde > datos.periodoHasta) {
    throw new Error("La fecha inicial de la factura no puede ser posterior a la final.");
  }
  if (datos.diasPeriodo !== undefined && (!Number.isSafeInteger(datos.diasPeriodo) || datos.diasPeriodo <= 0)) {
    throw new Error("Los días facturados deben ser un número entero positivo.");
  }
  if (detalle.diasPeriodoEstimados && datos.diasPeriodo) datos.diasPeriodoEstimados = true;
  for (const [seccion, titulo, columnas] of secciones) {
    const lineas = (detalle[seccion] ?? []).flatMap((linea) => {
      const valores = Object.fromEntries(columnas.slice(1).map(([campo]) => [campo, convertir(linea[campo])]).filter(([, valor]) => valor !== undefined));
      if (!Object.keys(valores).length) return [];
      if (!linea.tramo?.trim()) throw new Error(`Indica el periodo o concepto en «${titulo}».`);
      if (valores.dias !== undefined && (!Number.isSafeInteger(valores.dias) || valores.dias <= 0)) {
        throw new Error("Los días de cada línea de potencia deben ser un número entero positivo.");
      }
      return [{ tramo: linea.tramo, ...valores }];
    });
    if (lineas.length) datos[seccion] = lineas;
  }
  return datos;
}
