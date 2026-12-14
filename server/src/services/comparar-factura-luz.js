import { normalizarDetalleFactura } from "./factura-luz-detalle.js";

const periodos = ["P1", "P2", "P3", "P4", "P5", "P6"];
export const esTarifaSeisPeriodos = (tarifa) => /^(3[.,]0|6[.,][1-4])\s*TD/i.test(String(tarifa ?? "").trim());
const redondear = (valor) => Math.round((valor + Number.EPSILON) * 100) / 100;
const importe = (valor) => typeof valor === "number" && Number.isFinite(valor) ? valor : undefined;
const noNegativo = (valor) => importe(valor) >= 0 ? valor : undefined;
const coincide = (a, b) => a != null && b != null && Math.abs(a - b) < 0.021;
const extras = {
  reactiva: "energía reactiva", excesos: "excesos de potencia", alquiler: "alquiler de equipo", otros: "otros cargos o descuentos",
};

export function compararFacturaLuz(referencia, condiciones = {}) {
  condiciones ??= {};
  const factura = normalizarDetalleFactura(referencia);
  const faltan = [];
  const oferta = {
    potencia: {}, energia: {},
    redModo: ["incluida", "separada"].includes(condiciones.redModo) ? condiciones.redModo : undefined,
    red: noNegativo(condiciones.red),
    ...Object.fromEntries(Object.keys(extras).map((campo) => [campo, importe(condiciones[campo])])),
    impuesto: noNegativo(condiciones.impuesto), iva: noNegativo(condiciones.iva),
  };
  for (const concepto of ["potencia", "energia"]) {
    for (const periodo of periodos) {
      const precio = noNegativo(condiciones[concepto]?.[periodo]);
      if (precio !== undefined) oferta[concepto][periodo] = precio;
    }
  }
  if (!factura) return { oferta, faltan: ["Carga el desglose de la factura de referencia."] };
  if (!factura.periodoDesde || !factura.periodoHasta || factura.periodoDesde >= factura.periodoHasta || !factura.diasPeriodo) {
    faltan.push("Confirma las fechas y los días del periodo facturado.");
  }
  if (!(factura.importeTotal > 0) || !coincide(factura.importeTotal, factura.baseImponible + factura.importeIva)) {
    faltan.push("Confirma el total de la factura, su base imponible y el IVA.");
  }
  if (!coincide(factura.importeTerminoEnergia, (factura.energia ?? []).reduce((total, linea) => total + (linea.importe ?? NaN), 0)) ||
      !coincide(factura.importeTerminoPotencia, (factura.potencia ?? []).reduce((total, linea) => total + (linea.importe ?? NaN), 0))) {
    faltan.push("Los importes de las líneas deben cuadrar con los subtotales de potencia y energía.");
  }
  const consumo = (factura.energia ?? []).reduce((total, linea) => total + (linea.kwh ?? NaN), 0);
  if (!coincide(factura.consumoPeriodo, consumo)) faltan.push("El consumo de las líneas debe cuadrar con el total de kWh facturado.");
  const lineas = {};
  for (const concepto of ["potencia", "energia"]) {
    const presentes = new Set();
    lineas[concepto] = (factura[concepto] ?? []).map((linea) => {
      const periodo = /^P[1-6](?!\w)/i.exec(linea.tramo)?.[0].toUpperCase();
      const cantidad = concepto === "potencia" ? linea.kw : linea.kwh;
      const dias = concepto === "potencia" ? linea.dias : 1;
      if (!periodo || noNegativo(cantidad) === undefined || !(dias > 0)) {
        faltan.push(`Revisa el periodo o las cantidades de ${concepto}: ${linea.tramo}.`);
        return null;
      }
      presentes.add(periodo);
      const precio = oferta[concepto][periodo];
      if (precio === undefined) faltan.push(`Falta el precio ofertado de ${concepto} ${periodo}.`);
      return { periodo, tramo: linea.tramo, cantidad, dias, precio, importe: redondear(cantidad * dias * precio) };
    });
    if (concepto === "potencia" && presentes.size !== 6) faltan.push("El desglose debe incluir los seis periodos de potencia.");
    if (concepto === "potencia" && factura.diasPeriodo && presentes.size === 6 &&
        periodos.some((periodo) => lineas.potencia.reduce((total, linea) => total + (linea?.periodo === periodo ? linea.dias : 0), 0) !== factura.diasPeriodo)) {
      faltan.push("Los días de cada periodo de potencia no cuadran con la duración de la factura.");
    }
    if (concepto === "energia" && !presentes.size) faltan.push("Faltan las líneas de consumo por periodo.");
  }
  if (!oferta.redModo || (oferta.redModo === "separada" && oferta.red === undefined)) faltan.push("Indica si la red ya está incluida en los precios o introduce su coste separado (€).");
  for (const [campo, etiqueta] of Object.entries(extras)) {
    if (oferta[campo] === undefined) faltan.push(`Indica el importe de ${etiqueta} (0 si no se cobra).`);
  }
  if (oferta.impuesto === undefined || oferta.iva === undefined) faltan.push("Confirma los porcentajes del impuesto eléctrico y del IVA aplicables.");
  if (oferta.impuesto > 100 || oferta.iva > 100) faltan.push("Los tipos de impuesto deben expresarse como porcentajes entre 0 y 100.");
  if (faltan.length) return { factura, oferta, faltan: [...new Set(faltan)] };
  const potencia = redondear(lineas.potencia.reduce((total, linea) => total + linea.importe, 0));
  const energia = redondear(lineas.energia.reduce((total, linea) => total + linea.importe, 0));
  const red = oferta.redModo === "separada" ? oferta.red : 0;
  const baseImpuesto = redondear(potencia + energia + red + oferta.reactiva + oferta.excesos + oferta.otros);
  if (baseImpuesto < 0) return { factura, oferta, faltan: ["Los importes de oferta producen una base del impuesto eléctrico negativa."] };
  const impuesto = redondear(baseImpuesto * oferta.impuesto / 100);
  const baseIva = redondear(baseImpuesto + impuesto + oferta.alquiler);
  const iva = redondear(baseIva * oferta.iva / 100);
  const total = redondear(baseIva + iva);
  if (!Number.isFinite(total)) return { factura, oferta, faltan: ["Revisa las cantidades y precios: el total no es válido."] };
  const diferencia = redondear(factura.importeTotal - total);
  return { factura, oferta, faltan: [], resultado: {
    lineas, potencia, energia, red, baseImpuesto, impuesto, baseIva, iva,
    actual: factura.importeTotal, total, diferencia, porcentaje: redondear(diferencia * 100 / factura.importeTotal),
  } };
}
