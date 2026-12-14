import Cliente from "../models/Cliente.js";
import FacturaVenta from "../models/FacturaVenta.js";
import Presupuesto from "../models/Presupuesto.js";
import AlbaranVenta from "../models/AlbaranVenta.js";
import OrdenTrabajo from "../models/OrdenTrabajo.js";
import OrdenServicio from "../models/OrdenServicio.js";
import Empresa from "../models/Empresa.js";
import { formatearIban } from "./cuentaFactura.js";

const euros = (n) => new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(Number(n) || 0);
const fechaEs = (f) => (f ? new Date(f).toLocaleDateString("es-ES") : "");
const dirTexto = (d) =>
  [d?.calle, d?.cp, d?.ciudad, d?.provincia]
    .map((p) => String(p ?? "").trim())
    .filter(Boolean)
    .join(", ");

function netoLinea(l) {
  return (Number(l.cantidad) || 0) * (Number(l.precioUnitario) || 0) * (1 - (Number(l.descuento) || 0) / 100);
}

const ivaLinea = (l) => netoLinea(l) * ((Number(l.iva) || 0) / 100);
const totalLineaConIva = (l) => netoLinea(l) + ivaLinea(l);

// Los trabajos solicitados se apuntan en renglones sueltos (uno por trabajo);
// al imprimir se juntan los renglones del mismo párrafo con "·" para que el
// texto fluya en línea y aproveche el ancho de la caja, en vez de llenarla
// de arriba a abajo con media caja vacía. Los párrafos (línea en blanco) se
// respetan como separación.
export function compactarRenglones(texto) {
  return String(texto ?? "")
    .split(/\n\s*\n+/)
    .map((parrafo) =>
      parrafo
        .split(/\n+/)
        .map((l) => l.trim())
        .filter(Boolean)
        .join(" · ")
    )
    .filter(Boolean)
    .join("\n");
}

// Lista de trabajos para el parte: un trabajo por renglón (de arriba a abajo,
// como lo apuntan en el taller) y las cabeceras del tipo "POR CUENTA DEL
// CLIENTE:" quedan marcadas con ⟦⟧ para que el motor de impresión las
// subraye: así se ve de un vistazo qué trabajos va a pagar cada parte.
export function listaTrabajos(texto) {
  return String(texto ?? "")
    .split("\n")
    .map((l) => (/^\s*por cuenta de/i.test(l) ? `⟦${l.trim()}⟧` : l))
    .join("\n");
}

// Franquicia del seguro: viaja como línea negativa en la factura a la
// aseguradora ("Franquicia a cargo del cliente…"). En el impreso de taller
// se saca de las líneas y se muestra en los totales.
const esLineaFranquicia = (l) =>
  Number(l.precioUnitario) < 0 && String(l.descripcion ?? "").toLowerCase().startsWith("franquicia");

// Secciones de la factura de taller, en el orden en que se imprimen.
const SECCIONES_TALLER = [
  { clave: "piezas", titulo: "PIEZAS SUSTITUIDAS" },
  { clave: "mo_chapa", titulo: "MANO DE OBRA CHAPA" },
  { clave: "mo_pintura", titulo: "MANO DE OBRA PINTURA / MATERIAL" },
];

// Convierte las líneas de la factura en filas de impresión. Si alguna línea
// tiene sección de taller, el impreso se agrupa en bloques con cabecera y
// subtotal por bloque; si no, sale plano como siempre.
function filasImpresion(lineas, conDto) {
  const fila = (l) => ({
    concepto: `${l.codigo ? `${l.codigo} · ` : ""}${l.descripcion ?? ""}${l.detalle ? `\n${l.detalle}` : ""}`,
    cantidad: l.cantidad ?? "",
    precio: euros(l.precioUnitario),
    dto: conDto ? ((Number(l.descuento) || 0) > 0 ? `${l.descuento}%` : "") : null,
    iva: `${l.iva ?? 0}%`,
    importe: euros(netoLinea(l)),
  });

  const agrupar = lineas.some((l) => l.seccion);
  if (!agrupar) return lineas.map(fila);

  const filas = [];
  const sinSeccion = lineas.filter((l) => !l.seccion);
  const grupos = [
    ...SECCIONES_TALLER.map((s) => ({ ...s, lineas: lineas.filter((l) => l.seccion === s.clave) })),
    { clave: "_otros", titulo: "OTROS CONCEPTOS", lineas: sinSeccion },
  ].filter((g) => g.lineas.length > 0);

  for (const g of grupos) {
    filas.push({ concepto: g.titulo, _fila: "cabecera" });
    for (const l of g.lineas) filas.push(fila(l));
    const subtotal = g.lineas.reduce((acc, l) => acc + totalLineaConIva(l), 0);
    filas.push({ concepto: `Subtotal ${g.titulo.toLowerCase()}`, importe: euros(subtotal), _fila: "subtotal" });
  }
  return filas;
}

async function datosEmpresa() {
  const e = await Empresa.findOne().lean();
  return {
    nombre: e?.nombre ?? "",
    nif: e?.nif ?? "",
    direccion: dirTexto(e?.direccion),
    telefono: e?.telefono ?? "",
    email: e?.email ?? "",
    logoUrl: e?.logoUrl ?? "",
    iban: formatearIban(e?.sepa?.iban),
  };
}

async function datosFacturaVenta(id) {
  const f = await FacturaVenta.findById(id).populate("cliente").lean();
  if (!f) throw new Error("Factura no encontrada");
  const emp = await datosEmpresa();
  const c = f.estado !== "borrador" && f.clienteFiscal
    ? { ...(f.cliente ?? {}), nombre: f.clienteFiscal.nombre ?? "", nif: f.clienteFiscal.nif ?? "", direccion: f.clienteFiscal.direccion ?? {} }
    : f.cliente ?? {};
  const todas = f.lineas ?? [];
  const conDto = todas.some((l) => (Number(l.descuento) || 0) > 0);

  // Franquicia: línea negativa interna que en el impreso pasa a los totales.
  const lineaFranquicia = todas.find(esLineaFranquicia);
  const lineas = todas.filter((l) => l !== lineaFranquicia);
  const franquicia = lineaFranquicia ? Math.abs(totalLineaConIva(lineaFranquicia)) : 0;
  const totalReparacion = lineas.reduce((acc, l) => acc + totalLineaConIva(l), 0);
  const descuentoTotal = todas.reduce(
    (acc, l) => acc + (Number(l.cantidad) || 0) * (Number(l.precioUnitario) || 0) * ((Number(l.descuento) || 0) / 100),
    0
  );

  // Datos del taller cuando la factura nace de una orden de trabajo:
  // matrícula, vehículo, orden, compañía y siniestro para la cabecera.
  let ot = null;
  if (f.origen?.ordenTrabajo) {
    ot = await OrdenTrabajo.findById(f.origen.ordenTrabajo)
      .populate("vehiculo", "marca modelo matricula")
      .populate("aseguradora", "nombre")
      .lean();
  }

  const formData = {
    "empresa.nombre": emp.nombre,
    "empresa.nif": emp.nif,
    "empresa.direccion": emp.direccion,
    "empresa.telefono": emp.telefono,
    "empresa.email": emp.email,
    "empresa.logo": "{{empresa.logo}}",
    "documento.tipo": f.estado === "borrador" ? "FACTURA (BORRADOR)" : "FACTURA",
    "documento.numero": f.serieNumero ?? "",
    "documento.fecha": fechaEs(f.fechaExpedicion),
    "documento.estado": f.estado ?? "",
    "cliente.nombre": c.nombre ?? "",
    "cliente.nif": c.nif ?? "",
    "cliente.direccion": dirTexto(c.direccion),
    "cliente.telefono": c.telefono ?? "",
    "cliente.email": c.email ?? "",
    // Si la orden se borró después de facturar, se usa la copia que la
    // factura guardó al crearse (f.taller): la reimpresión sale igual.
    "taller.orden": ot?.numero ?? f.taller?.orden ?? "",
    "taller.matricula": ot?.matricula ?? f.matricula ?? "",
    "taller.vehiculo": ot
      ? [ot.vehiculo?.marca, ot.vehiculo?.modelo].filter(Boolean).join(" ")
      : (f.taller?.vehiculo ?? ""),
    "taller.km": ot?.km
      ? `${Number(ot.km).toLocaleString("es-ES")} km`
      : f.taller?.km
        ? `${Number(f.taller.km).toLocaleString("es-ES")} km`
        : "",
    "taller.aseguradora": ot?.aseguradora?.nombre ?? f.taller?.aseguradora ?? "",
    "taller.siniestro": ot?.numeroSiniestro ?? f.taller?.siniestro ?? "",
    "taller.fechaEntrada": ot
      ? fechaEs(ot.fechaEntrada)
      : f.taller?.fechaEntrada
        ? fechaEs(f.taller.fechaEntrada)
        : "",
    "totales.base": euros(f.baseImponible),
    "totales.iva": euros(f.cuotaIva),
    "totales.total": euros(f.total),
    // Totales de taller: etiqueta y valor van juntos; si no aplica, vacío.
    "totales.totalReparacion": franquicia > 0 ? euros(totalReparacion) : "",
    "totales.totalReparacionLabel": franquicia > 0 ? "Total reparación" : "",
    "totales.franquicia": franquicia > 0 ? `− ${euros(franquicia)}` : "",
    "totales.franquiciaLabel": franquicia > 0 ? "Franquicia a cargo del cliente" : "",
    "totales.descuento": descuentoTotal > 0 ? `− ${euros(descuentoTotal)}` : "",
    "totales.descuentoLabel": descuentoTotal > 0 ? "Descuento" : "",
    "pago.metodo": f.metodoPago ?? "",
    "empresa.iban": emp.iban,
    "pago.iban": emp.iban,
    "pago.cuenta": emp.iban ? `C/C ${emp.iban}` : "",
    "pago.vencimiento": fechaEs(f.vencimiento),
    "notas": f.descripcion ?? "",
  };

  // Tabla de líneas: usamos la primera tabla de la plantilla. Con secciones
  // de taller sale agrupada en bloques con cabecera y subtotal.
  formData.lineas = filasImpresion(lineas, conDto);

  return { formData, logoUrl: emp.logoUrl, qrContenido: f.verifactu?.qrContenido, estado: f.estado };
}

async function datosPresupuestoVenta(id) {
  const p = await Presupuesto.findById(id).populate("cliente").lean();
  if (!p) throw new Error("Presupuesto no encontrado");
  const emp = await datosEmpresa();
  const c = p.cliente ?? {};
  const conDto = (p.lineas ?? []).some((l) => (Number(l.descuento) || 0) > 0);

  const formData = {
    "empresa.nombre": emp.nombre,
    "empresa.nif": emp.nif,
    "empresa.direccion": emp.direccion,
    "empresa.telefono": emp.telefono,
    "empresa.email": emp.email,
    "empresa.logo": "{{empresa.logo}}",
    "documento.tipo": "PRESUPUESTO",
    "documento.numero": p.serieNumero ?? "",
    "documento.fecha": fechaEs(p.fecha),
    "documento.validez": p.validezDias ? `${p.validezDias} días` : "",
    "documento.estado": p.estado ?? "",
    "cliente.nombre": c.nombre ?? "",
    "cliente.nif": c.nif ?? "",
    "cliente.direccion": dirTexto(c.direccion),
    "cliente.telefono": c.telefono ?? "",
    "cliente.email": c.email ?? "",
    "totales.base": euros(p.baseImponible),
    "totales.iva": euros(p.cuotaIva),
    "totales.total": euros(p.total),
    "notas": "",
  };

  formData.lineas = (p.lineas ?? []).map((l) => ({
    concepto: l.detalle ? `${l.descripcion ?? ""}\n${l.detalle}` : (l.descripcion ?? ""),
    cantidad: l.cantidad ?? "",
    precio: euros(l.precioUnitario),
    dto: conDto ? ((Number(l.descuento) || 0) > 0 ? `${l.descuento}%` : "") : null,
    iva: `${l.iva ?? 0}%`,
    importe: euros(netoLinea(l)),
  }));

  return { formData, logoUrl: emp.logoUrl };
}

async function datosAlbaranVenta(id) {
  const a = await AlbaranVenta.findById(id).populate("cliente").lean();
  if (!a) throw new Error("Albarán no encontrado");
  const emp = await datosEmpresa();
  const c = a.cliente ?? {};
  const conDto = (a.lineas ?? []).some((l) => (Number(l.descuento) || 0) > 0);

  const formData = {
    "empresa.nombre": emp.nombre,
    "empresa.nif": emp.nif,
    "empresa.direccion": emp.direccion,
    "empresa.telefono": emp.telefono,
    "empresa.email": emp.email,
    "empresa.logo": "{{empresa.logo}}",
    "documento.tipo": "ALBARÁN",
    "documento.numero": a.serieNumero ?? "",
    "documento.fecha": fechaEs(a.fecha),
    "documento.estado": a.estado ?? "",
    "cliente.nombre": c.nombre ?? "",
    "cliente.nif": c.nif ?? "",
    "cliente.direccion": dirTexto(c.direccion),
    "cliente.telefono": c.telefono ?? "",
    "cliente.email": c.email ?? "",
    "firma.nombre": a.firmaEntrega?.nombre ?? "",
    "firma.dni": a.firmaEntrega?.dni ?? "",
    "firma.fecha": a.firmaEntrega?.fecha ? `${new Date(a.firmaEntrega.fecha).toLocaleDateString("es-ES")} ${new Date(a.firmaEntrega.fecha).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })}` : "",
    "notas": "",
  };

  formData.lineas = (a.lineas ?? []).map((l) => ({
    concepto: l.detalle ? `${l.descripcion ?? ""}\n${l.detalle}` : (l.descripcion ?? ""),
    cantidad: l.cantidad ?? "",
    precio: euros(l.precioUnitario),
    dto: conDto ? ((Number(l.descuento) || 0) > 0 ? `${l.descuento}%` : "") : null,
    iva: `${l.iva ?? 0}%`,
    importe: euros(netoLinea(l)),
  }));

  return { formData, logoUrl: emp.logoUrl, firma: a.firmaEntrega };
}

async function datosOrdenTrabajo(id) {
  const o = await OrdenTrabajo.findById(id).populate("cliente vehiculo aseguradora").lean();
  if (!o) throw new Error("Orden no encontrada");
  const emp = await datosEmpresa();
  const c = o.cliente ?? {};
  const v = o.vehiculo ?? {};
  const aseg = o.aseguradora ?? {};

  const formData = {
    "empresa.nombre": emp.nombre,
    "empresa.nif": emp.nif,
    "empresa.direccion": emp.direccion,
    "empresa.telefono": emp.telefono,
    "empresa.email": emp.email,
    "empresa.logo": "{{empresa.logo}}",
    "documento.tipo": "PARTE DE TRABAJO",
    "documento.numero": o.numero ?? "",
    "documento.fecha": fechaEs(o.fechaEntrada),
    "cliente.nombre": c.nombre ?? o.clienteNombre ?? "",
    "cliente.nif": c.nif ?? "",
    "cliente.direccion": dirTexto(c.direccion),
    "cliente.telefono": c.telefono ?? o.telefono ?? "",
    "cliente.email": c.email ?? "",
    "vehiculo.matricula": o.matricula ?? "",
    "vehiculo.marca": v.marca ?? "",
    "vehiculo.modelo": v.modelo ?? "",
    "vehiculo.km": o.km != null ? Number(o.km).toLocaleString("es-ES") : "",
    "vehiculo.entrada": fechaEs(o.fechaEntrada),
    "vehiculo.entregaPrevista": fechaEs(o.fechaEntregaPrevista),
    "seguro.compania": aseg.nombre ?? "",
    "seguro.siniestro": o.numeroSiniestro ?? "",
    "seguro.franquicia": Number(o.franquicia) > 0 ? euros(o.franquicia) : "",
    // Línea compuesta para la plantilla: "AXA · Siniestro 1234" o "Particular".
    "seguro.texto": aseg.nombre
      ? `Compañía: ${aseg.nombre}${o.numeroSiniestro ? ` · Siniestro: ${o.numeroSiniestro}` : ""}${Number(o.franquicia) > 0 ? ` · Franquicia cliente: ${euros(o.franquicia)}` : ""}`
      : "Particular",
    "trabajos.tipo": (o.trabajos ?? []).join(", "),
    "trabajos.motivo": listaTrabajos(o.motivo),
    // La orden impresa va al taller: trabajos y cantidades, nunca precios.
    "totales.total": "",
  };

  formData.lineas = (o.lineas ?? []).map((l) => ({
    concepto: l.detalle ? `${l.descripcion ?? ""}\n${l.detalle}` : (l.descripcion ?? ""),
    tipo: l.tipo === "mano_obra" ? "Mano de obra" : l.tipo === "material" ? "Material" : "",
    cantidad: l.cantidad ?? "",
    precio: "",
    dto: "",
    iva: "",
    importe: "",
  }));

  return { formData, logoUrl: emp.logoUrl };
}

async function datosOrdenServicio(id) {
  const o = await OrdenServicio.findById(id).populate("cliente aparato").lean();
  if (!o) throw new Error("Orden SAT no encontrada");
  const emp = await datosEmpresa();
  const c = o.cliente ?? {};
  const ap = o.aparato ?? {};

  const formData = {
    "empresa.nombre": emp.nombre,
    "empresa.nif": emp.nif,
    "empresa.direccion": emp.direccion,
    "empresa.telefono": emp.telefono,
    "empresa.email": emp.email,
    "empresa.logo": "{{empresa.logo}}",
    "documento.tipo": "PARTE DE TRABAJO SAT",
    "documento.numero": o.numero ?? "",
    "documento.fecha": fechaEs(o.fechaEntrada),
    "cliente.nombre": c.nombre ?? o.clienteNombre ?? "",
    "cliente.nif": c.nif ?? "",
    "cliente.direccion": dirTexto(c.direccion),
    "cliente.telefono": c.telefono ?? o.telefono ?? "",
    "cliente.email": c.email ?? "",
    "aparato.descripcion": o.aparatoDescripcion ?? "",
    "aparato.tipo": ap.tipo ?? "",
    "aparato.marca": ap.marca ?? "",
    "aparato.modelo": ap.modelo ?? "",
    "aparato.serie": ap.numeroSerie ?? "",
    "aparato.accesorios": o.accesorios ?? "",
    "aparato.estadoFisico": o.estadoFisico ?? "",
    "aparato.averia": compactarRenglones(o.averia),
    "aparato.diagnostico": compactarRenglones(o.diagnostico),
    "aparato.garantia": o.garantia === "en_garantia" ? "En garantía" : "Sin garantía",
    "totales.total": euros((o.lineas ?? []).reduce((s, l) => s + netoLinea(l) * (1 + (Number(l.iva) || 0) / 100), 0)),
  };

  formData.lineas = (o.lineas ?? []).map((l) => ({
    concepto: l.detalle ? `${l.descripcion ?? ""}\n${l.detalle}` : (l.descripcion ?? ""),
    tipo: l.tipo === "mano_obra" ? "Mano de obra" : l.tipo === "material" ? "Material" : "",
    cantidad: l.cantidad ?? "",
    precio: euros(l.precioUnitario),
    dto: (Number(l.descuento) || 0) > 0 ? `${l.descuento}%` : "",
    iva: `${l.iva ?? 0}%`,
    importe: euros(netoLinea(l)),
  }));

  return { formData, logoUrl: emp.logoUrl };
}

export async function datosParaPdf(tipo, id) {
  switch (tipo) {
    case "factura-venta":
      return datosFacturaVenta(id);
    case "presupuesto-venta":
      return datosPresupuestoVenta(id);
    case "albaran-venta":
      return datosAlbaranVenta(id);
    case "parte-taller":
      return datosOrdenTrabajo(id);
    case "parte-sat":
      return datosOrdenServicio(id);
    default:
      throw new Error(`Tipo de documento no soportado: ${tipo}`);
  }
}

export { netoLinea, euros, fechaEs, dirTexto };
