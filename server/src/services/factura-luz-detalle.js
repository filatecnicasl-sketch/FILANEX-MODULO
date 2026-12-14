export const CAMPOS_FACTURA = {
  consumoPeriodo: "Consumo total de la factura en kWh",
  importeTerminoPotencia: "Subtotal impreso del término de potencia en euros",
  importeTerminoEnergia: "Subtotal impreso del término de energía en euros, sin costes de red aparte",
  importeRed: "Subtotal impreso del coste de red eléctrica si se desglosa aparte",
  importeReactiva: "Importe del término de energía reactiva",
  importeExcesos: "Importe del término de excesos de potencia",
  baseImpuestoElectricidad: "Base del impuesto sobre la electricidad en euros",
  porcentajeImpuestoElectricidad: "Tipo del impuesto eléctrico en porcentaje, no en tanto por uno",
  importeImpuestoElectricidad: "Importe del impuesto eléctrico en euros",
  importeAlquiler: "Importe del alquiler del equipo de medida",
  baseImponible: "Base imponible total antes de IVA",
  importeIva: "Cuota total de IVA en euros",
  importeTotal: "Total de la factura con impuestos en euros",
};

export const LINEAS_FACTURA = {
  potencia: { kw: "Potencia facturada en kW", dias: "Días de esta línea", precio: "Precio en EUR/kW/día" },
  energia: { kwh: "Energía facturada en kWh", precio: "Precio en EUR/kWh" },
  red: { kwh: "Energía de la línea en kWh", precio: "Precio de red en EUR/kWh" },
  otros: {},
};

export function fechaFactura(valor) {
  if (typeof valor !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return undefined;
  const fecha = new Date(valor);
  return Number.isFinite(fecha.getTime()) && fecha.toISOString().slice(0, 10) === valor ? valor : undefined;
}

const numero = (valor) => typeof valor === "number" && Number.isFinite(valor) ? valor : undefined;
const dias = (valor) => Number.isSafeInteger(valor) && valor > 0 ? valor : undefined;

export function normalizarDetalleFactura(detalle) {
  if (!detalle || typeof detalle !== "object" || Array.isArray(detalle)) return undefined;
  const resultado = {};
  for (const campo of Object.keys(CAMPOS_FACTURA)) {
    const valor = numero(detalle[campo]);
    if (valor !== undefined) resultado[campo] = valor;
  }
  for (const campo of ["periodoDesde", "periodoHasta"]) {
    const fecha = fechaFactura(detalle[campo]);
    if (fecha) resultado[campo] = fecha;
  }
  if (dias(detalle.diasPeriodo)) {
    resultado.diasPeriodo = detalle.diasPeriodo;
    if (detalle.diasPeriodoEstimados === true) resultado.diasPeriodoEstimados = true;
  }
  for (const [seccion, campos] of Object.entries(LINEAS_FACTURA)) {
    if (!Array.isArray(detalle[seccion])) continue;
    const lineas = [];
    for (const linea of detalle[seccion].slice(0, 120)) {
      if (!linea || typeof linea.tramo !== "string" || !linea.tramo.trim()) continue;
      const limpia = { tramo: linea.tramo.trim().slice(0, 120) };
      for (const campo of [...Object.keys(campos), "importe"]) {
        const valor = campo === "dias" ? dias(linea[campo]) : numero(linea[campo]);
        if (valor !== undefined) limpia[campo] = valor;
      }
      if (Object.keys(limpia).length > 1) lineas.push(limpia);
    }
    if (lineas.length) resultado[seccion] = lineas;
  }
  if (!Object.keys(CAMPOS_FACTURA).some((campo) => campo in resultado) &&
      !Object.keys(LINEAS_FACTURA).some((campo) => campo in resultado)) return undefined;
  return resultado;
}

export function avisosDetalleFactura(detalle) {
  if (!detalle) return [];
  const avisos = [];
  const difiere = (real, calculado) => Math.abs(real - calculado) > 0.02000001;
  for (const [seccion, subtotal, etiqueta] of [
    ["potencia", "importeTerminoPotencia", "potencia"],
    ["energia", "importeTerminoEnergia", "energía"],
    ["red", "importeRed", "coste de red"],
  ]) {
    const lineas = detalle[seccion] ?? [];
    const factores = seccion === "potencia" ? ["kw", "dias", "precio"] : ["kwh", "precio"];
    if (lineas.some((linea) => linea.importe != null && factores.every((campo) => linea[campo] != null) &&
        difiere(linea.importe, factores.reduce((producto, campo) => producto * linea[campo], 1)))) {
      avisos.push(`Revisa las cantidades, precios e importes de ${etiqueta}: alguna línea no cuadra.`);
    }
    if (detalle[subtotal] != null && lineas.length && lineas.every((linea) => linea.importe != null) &&
        difiere(detalle[subtotal], lineas.reduce((suma, linea) => suma + linea.importe, 0))) {
      avisos.push(`Las líneas de ${etiqueta} no suman el subtotal impreso.`);
    }
  }
  const subtotales = ["importeTerminoPotencia", "importeTerminoEnergia", "importeRed", "importeReactiva",
    "importeExcesos", "importeImpuestoElectricidad", "importeAlquiler"];
  if (detalle.baseImponible != null && detalle.importeTerminoPotencia != null && detalle.importeTerminoEnergia != null &&
      (detalle.otros ?? []).every((linea) => linea.importe != null)) {
    const suma = subtotales.reduce((total, campo) => total + (detalle[campo] ?? 0), 0) +
      (detalle.otros ?? []).reduce((total, linea) => total + linea.importe, 0);
    if (difiere(detalle.baseImponible, suma)) avisos.push("Los conceptos leídos no suman la base imponible; puede faltar algún cargo o descuento.");
  }
  if (detalle.baseImponible != null && detalle.importeIva != null && detalle.importeTotal != null &&
      difiere(detalle.importeTotal, detalle.baseImponible + detalle.importeIva)) {
    avisos.push("La base imponible más el IVA no coincide con el total impreso.");
  }
  if (detalle.baseImpuestoElectricidad != null && detalle.porcentajeImpuestoElectricidad != null &&
      detalle.importeImpuestoElectricidad != null && difiere(detalle.importeImpuestoElectricidad,
        detalle.baseImpuestoElectricidad * detalle.porcentajeImpuestoElectricidad / 100)) {
    avisos.push("El importe del impuesto eléctrico no coincide con la base y el porcentaje leídos.");
  }
  return avisos;
}

export function detalleDesdeOcr(extraccion) {
  if (extraccion.tipo !== "luz") return undefined;
  const desde = fechaFactura(extraccion.periodoDesde);
  const hasta = fechaFactura(extraccion.periodoHasta);
  const leidos = dias(extraccion.diasPeriodo);
  const estimados = desde && hasta && hasta > desde ? (Date.parse(hasta) - Date.parse(desde)) / 86400000 : undefined;
  return normalizarDetalleFactura({
    consumoPeriodo: extraccion.consumoPeriodo,
    importeTerminoEnergia: extraccion.importeTerminoEnergia,
    importeTotal: extraccion.importeTotal,
    energia: extraccion.preciosEnergia,
    ...extraccion.facturaDetalle,
    periodoDesde: desde,
    periodoHasta: hasta,
    diasPeriodo: leidos ?? estimados,
    diasPeriodoEstimados: !leidos && Boolean(estimados),
  });
}
