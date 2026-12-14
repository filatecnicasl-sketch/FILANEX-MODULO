import { CAMPOS_FACTURA, LINEAS_FACTURA } from "./factura-luz-detalle.js";
import { generarJsonGemini, MODELOS_CALIDAD, MODELOS_RAPIDOS } from "./gemini.js";
import { prepararParaOcr } from "./imagen-ocr.js";
import { revisarTicket, revisarDocumentoCompra, revisarValoracion, revisarFacturaEnergia, revisarCampanaPrecios, revisarAutofactura } from "./validar-ocr.js";

// Extracción OCR de documentos con Gemini (visión).
// Salida garantizada en JSON mediante responseSchema.
// La elección de modelo, los reintentos y el tiempo máximo viven en
// services/gemini.js, compartidos con el resto de usos de IA.
//
// Estrategia de dos niveles (rápido y robusto a la vez):
//   1. Se prepara la imagen (orientación correcta y peso reducido).
//   2. Se lee con el modelo rápido, que tarda 1-2 s.
//   3. Se revisa el resultado con reglas duras (importes que cuadren, NIF con
//      letra correcta, fecha posible…). Si pasa, se devuelve: caso normal.
//   4. Si no pasa, se repite con el modelo de calidad. Solo los documentos
//      difíciles pagan la espera larga.
// El resultado indica en `_ocr` qué nivel se usó y qué quedó pendiente de
// revisar, para poder avisar al usuario.

async function generarJson(fichero, prompt, esquema, revisar) {
  const listo = await prepararParaOcr(fichero);
  const contents = [
    { inlineData: { mimeType: listo.mimetype, data: listo.buffer.toString("base64") } },
    { text: prompt },
  ];
  const timeoutMs = Number(process.env.GEMINI_TIMEOUT_OCR_MS) || 90000;

  let problemasRapido = [];
  if (revisar) {
    try {
      const t0 = Date.now();
      const rapido = await generarJsonGemini({
        contents,
        esquema,
        modelos: MODELOS_RAPIDOS,
        timeoutMs: Math.min(timeoutMs, 30000),
        etiqueta: "El servicio de OCR",
      });
      const { ok, problemas } = revisar(rapido);
      if (ok) {
        return { ...rapido, _ocr: { nivel: "rapido", ms: Date.now() - t0, avisos: [] } };
      }
      problemasRapido = problemas;
      console.warn(`OCR: primera lectura descartada (${problemas.join("; ")}), se repite con el modelo de calidad.`);
    } catch (err) {
      problemasRapido = [err.message];
    }
  }

  const t1 = Date.now();
  const bueno = await generarJsonGemini({
    contents,
    esquema,
    modelos: MODELOS_CALIDAD,
    // Un documento escaneado grande puede tardar bastante en analizarse: se
    // da margen amplio antes de pasar al siguiente modelo.
    timeoutMs,
    etiqueta: "El servicio de OCR",
  });
  // Si tampoco el modelo bueno cuadra, se entrega igualmente pero avisando:
  // es mejor que el usuario corrija cuatro campos a que no tenga nada.
  const revision = revisar ? revisar(bueno) : { ok: true, problemas: [] };
  return {
    ...bueno,
    _ocr: {
      nivel: "calidad",
      ms: Date.now() - t1,
      motivo: problemasRapido,
      avisos: revision.ok ? [] : revision.problemas,
    },
  };
}

const esquemaDocumento = {
  type: "OBJECT",
  properties: {
    tipoDocumento: { type: "STRING", enum: ["factura", "albaran"] },
    esGasto: {
      type: "BOOLEAN",
      description:
        "true si el documento es un ticket o factura de GASTO corriente (bar, restaurante, gasolinera, hotel, parking, peaje...) y no una compra de mercancía o servicios para el negocio",
    },
    proveedor: {
      type: "OBJECT",
      properties: {
        nombre: { type: "STRING" },
        nif: { type: "STRING" },
        direccion: { type: "STRING" },
        email: { type: "STRING" },
        telefono: { type: "STRING" },
      },
      required: ["nombre"],
    },
    numeroDocumento: { type: "STRING" },
    fecha: { type: "STRING", description: "Formato YYYY-MM-DD" },
    fechaVencimiento: {
      type: "STRING",
      description:
        "Fecha de vencimiento del pago impresa en la factura ('vencimiento', 'páguese antes del', 'fecha de pago'...), formato YYYY-MM-DD. Si la factura no la indica, omítela",
    },
    lineas: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          descripcion: { type: "STRING" },
          tipo: { type: "STRING", enum: ["articulo", "servicio"] },
          familia: {
            type: "STRING",
            description:
              "Categoría comercial corta en minúsculas (informatica, telefonia, perifericos, componentes, papeleria, fontaneria, electricidad, ferreteria, alimentacion...). Vacío si no se puede deducir.",
          },
          cantidad: { type: "NUMBER" },
          precioUnitario: { type: "NUMBER" },
          descuento: {
            type: "NUMBER",
            description: "Descuento de la línea en porcentaje (0 si no tiene)",
          },
          iva: { type: "NUMBER", description: "Porcentaje: 21, 10, 4 o 0" },
        },
        required: ["descripcion", "tipo", "cantidad", "precioUnitario", "iva"],
      },
    },
    baseImponible: { type: "NUMBER" },
    cuotaIva: { type: "NUMBER" },
    total: { type: "NUMBER" },
    divisa: {
      type: "STRING",
      enum: ["EUR", "USD", "OTRA"],
      description:
        "Moneda de los importes del documento: USD si es en dólares, EUR si es en euros, OTRA para cualquier otra moneda",
    },
    retencionPorcentaje: { type: "NUMBER", description: "Porcentaje de retención de IRPF que aparece en la factura (15, 19, 7, 2, 1) o 0 si no hay" },
    retencionImporte: { type: "NUMBER", description: "Importe de la retención de IRPF, en positivo" },
    esArrendamiento: { type: "BOOLEAN", description: "true si es alquiler/arrendamiento de inmueble urbano (local, oficina, nave)" },
    confianza: { type: "NUMBER", description: "De 0 (ilegible) a 1 (perfecta)" },
  },
  required: ["tipoDocumento", "proveedor", "lineas", "total", "confianza"],
};

const PROMPT = `Analiza el documento adjunto (factura o albarán de COMPRA recibido por una empresa española) y extrae sus datos.
Reglas:
- esGasto: true si es un ticket o factura de gasto corriente (comida de restaurante, combustible, hotel, parking, peaje, taxi...). Esos gastos no generan artículos de inventario. false si es compra de mercancía, material o servicios del negocio (lo habitual en facturas de proveedores).
- lineas[].tipo: "servicio" si no es un bien físico almacenable (telefonía, luz, agua, alquiler, consultoría, reparaciones, seguros...); "articulo" si son unidades de un producto.
- lineas[].familia: categoría comercial corta en minúsculas y sin acentos (informatica, telefonia, perifericos, componentes, papeleria, fontaneria, electricidad, ferreteria, alimentacion...). Sirve para aplicar el margen de venta por familia. Vacío si no está claro.
- Fecha en formato YYYY-MM-DD. Importes numéricos sin símbolo de moneda ni separador de miles.
- fechaVencimiento: SOLO si la factura imprime una fecha de vencimiento del pago. Es la fecha LÍMITE en que hay que pagar, no la fecha de emisión ni la de operación. Si no aparece, omítela: nunca la inventes ni pongas "fecha + 30 días".
- iva como porcentaje (21, 10, 4, 0). Si una línea no indica IVA, usa el tipo general del documento.
- descuento: si la línea lleva descuento (columnas "dto", "%", "desc.", bonificaciones...), pon en precioUnitario el precio BRUTO (antes del descuento) y en descuento el porcentaje. Si el precio impreso ya es neto o no hay descuento, pon descuento 0. Así cantidad × precio × (1 - descuento/100) debe cuadrar con el importe de la línea.
- RETENCIÓN DE IRPF: muchas facturas de profesionales (asesores, gestores, técnicos, abogados) llevan una línea "Retención IRPF −15 %" o "Ret. a cta IRPF". Si aparece, pon el porcentaje en retencionPorcentaje (15, 19, 7, 2, 1...) y el importe en positivo en retencionImporte. Si NO hay retención, omítelos. NO la metas como línea más: es un descuento fiscal del total, no una línea del documento.
- esArrendamiento: true solo si la factura es claramente de alquiler de local, oficina o nave (arrendamiento urbano), porque esas retenciones van al modelo 115 y no al 111.
- total: el importe final que hay que PAGAR al proveedor. Si la factura tiene retención, es base + IVA − retención (el total impreso del papel, que ya la descuenta).
- numeroDocumento: cópialo EXACTAMENTE, carácter a carácter. Los números de factura mezclan cifras y letras (p. ej. 5PS3H0LY-0001 lleva un CERO): distingue con mucho cuidado el cero (0) de la letra O mayúscula, y el uno (1) de las letras I, l y L. Si el PDF tiene texto seleccionable, copia el número del TEXTO REAL del documento, no del aspecto visual de la fuente (muchas fuentes dibujan el 0 igual que una O).
- divisa: la moneda de TODOS los importes del documento. Fíjate en el símbolo ($, €, £) o en el código ISO (USD, EUR, GBP...). Si es euros, EUR; si es dólares, USD; cualquier otra, OTRA.
- confianza: tu seguridad global en la extracción (0 = ilegible, 1 = perfecta).
- No inventes datos: si un campo no aparece en el documento, omítelo.`;

// Cero (0), O, uno (1), I, l y L son visualmente casi idénticos y hasta los
// modelos de IA los confunden al leer una factura. Cuando el PDF tiene capa
// de texto (los PDF "de verdad", no escaneados), el número de documento está
// ahí tal cual lo emitió el proveedor: se contrasta lo que leyó la IA con
// esa capa y, si hay una sola coincidencia inequívoca, se toma el texto real.
function claveAmbigua(texto) {
  return String(texto ?? "")
    .toUpperCase()
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
}

async function afinarNumeroConTextoPdf(fichero, extraccion) {
  const numero = extraccion?.numeroDocumento;
  if (!numero || fichero?.mimetype !== "application/pdf" || !fichero.buffer) return;
  if (!/[O0IlL1]/.test(numero)) return;
  let parser;
  try {
    const { PDFParse } = await import("pdf-parse");
    parser = new PDFParse({ data: fichero.buffer });
    // Los PDF a veces separan con caracteres invisibles de control (\u0000,
    // tabuladores raros...) lo que visualmente es un único número: se
    // sustituyen por un guion para que el número salga entero en el texto.
    const texto = ((await parser.getText())?.text ?? "").replace(
      /[\u0000-\u0008\u000B\u000C\u000E-\u001F]+/g,
      "-"
    );
    const runs = texto.match(/[A-Za-z0-9][A-Za-z0-9-]{2,}/g) ?? [];
    const candidatos = [
      ...new Set(
        runs.filter((t) => claveAmbigua(t) === claveAmbigua(numero) && t !== numero)
      ),
    ];
    if (candidatos.length === 1) {
      extraccion.numeroDocumento = candidatos[0];
      extraccion._ocr = extraccion._ocr ?? {};
      extraccion._ocr.numeroAfinado = true;
    }
  } catch {
    // PDF sin capa de texto (escaneado) o error de lectura: se queda
    // el número tal como lo leyó la IA.
  } finally {
    try {
      await parser?.destroy();
    } catch {
      /* sin más */
    }
  }
}

export async function extraerDocumentoCompra(fichero) {
  const extraccion = await generarJson(fichero, PROMPT, esquemaDocumento, revisarDocumentoCompra);
  await afinarNumeroConTextoPdf(fichero, extraccion);
  return extraccion;
}

// --- Tickets de gasto (facturas simplificadas) ---

const esquemaTicket = {
  type: "OBJECT",
  properties: {
    comercio: { type: "STRING", description: "Nombre del establecimiento" },
    nifComercio: { type: "STRING", description: "NIF/CIF del establecimiento si aparece" },
    fecha: { type: "STRING", description: "Formato YYYY-MM-DD" },
    concepto: { type: "STRING", description: "Resumen corto de lo comprado" },
    categoria: {
      type: "STRING",
      enum: [
        "combustible",
        "peaje_parking",
        "transporte",
        "dietas",
        "atenciones",
        "material",
        "suministros",
        "reparaciones",
        "alojamiento",
        "otros",
      ],
    },
    base: { type: "NUMBER", description: "Base imponible si aparece desglosada" },
    tipoIva: { type: "NUMBER", description: "Porcentaje de IVA: 21, 10, 4 o 0" },
    cuotaIva: { type: "NUMBER", description: "Cuota de IVA si aparece desglosada" },
    total: { type: "NUMBER", description: "Importe total pagado" },
    conDatosFiscales: {
      type: "BOOLEAN",
      description: "true solo si el ticket lleva impresos el nombre y el NIF del comprador",
    },
    confianza: { type: "NUMBER", description: "De 0 (ilegible) a 1 (perfecta)" },
  },
  required: ["comercio", "total", "confianza"],
};

const PROMPT_TICKET = `Analiza el ticket de compra adjunto (factura simplificada española, normalmente una foto de papel) y extrae sus datos.
Reglas:
- comercio: el nombre del establecimiento que cobra, no el del cliente.
- conDatosFiscales: true SOLO si el ticket lleva impresos el nombre y el NIF de la empresa COMPRADORA. Un ticket normal de caja no los lleva: entonces false.
- categoria: elige la que mejor encaje con lo comprado. Gasolina o diésel -> combustible. Parking, peaje, ORA -> peaje_parking. Bar, restaurante, menú -> dietas. Regalos o invitaciones a clientes -> atenciones. Tornillería, consumibles, herramienta pequeña -> material. Luz, agua, teléfono -> suministros. Hotel o pensión -> alojamiento.
- Importes numéricos, con punto decimal, sin símbolo de moneda ni separador de miles.
- Si el ticket solo muestra el total y el tipo de IVA, deja base y cuotaIva sin rellenar: se calculan después.
- tipoIva como porcentaje (21, 10, 4 o 0).
- Fecha en formato YYYY-MM-DD. Si el ticket no la lleva, omítela.
- No inventes datos: si un campo no se lee, omítelo.
- confianza: tu seguridad global en la extracción (0 = ilegible, 1 = perfecta).`;

// Lee la foto de un ticket y devuelve los datos del gasto. Nada se da por
// bueno: el gasto nace pendiente de revisión, igual que el OCR de compras.
export async function extraerTicket(fichero) {
  return generarJson(fichero, PROMPT_TICKET, esquemaTicket, revisarTicket);
}

// --- Valoraciones de siniestro (Audatex, GT Estimate, peritaciones) ---

const esquemaValoracion = {
  type: "OBJECT",
  properties: {
    matricula: { type: "STRING", description: "Matrícula sin espacios ni guiones" },
    marca: { type: "STRING" },
    modelo: { type: "STRING" },
    bastidor: { type: "STRING", description: "Número de bastidor / VIN (17 caracteres)" },
    kilometros: { type: "NUMBER", description: "Kilómetros del vehículo, número entero" },
    numeroSiniestro: { type: "STRING", description: "Número de siniestro o expediente" },
    poliza: { type: "STRING", description: "Número de póliza" },
    fechaSiniestro: { type: "STRING", description: "Fecha de ocurrencia del siniestro, formato YYYY-MM-DD" },
    compania: { type: "STRING", description: "Aseguradora que emite la valoración" },
    compromiso: { type: "BOOLEAN", description: "true si el documento indica compromiso de reparación del taller (la aseguradora se compromete a que el taller realice la reparación)" },
    observaciones: { type: "STRING" },
    secciones: {
      type: "ARRAY",
      description: "Imputaciones o grupos de trabajo de la valoración",
      items: {
        type: "OBJECT",
        properties: {
          nombre: { type: "STRING" },
          operaciones: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                tipo: { type: "STRING", enum: ["reparacion", "sustitucion"] },
                descripcion: { type: "STRING" },
                importe: { type: "NUMBER" },
              },
              required: ["tipo", "descripcion", "importe"],
            },
          },
        },
        required: ["nombre", "operaciones"],
      },
    },
  },
  required: ["secciones"],
};

const PROMPT_VALORACION = `Analiza la valoración de siniestro adjunta (documento de taller de chapa/pintura tipo Audatex, GT Estimate o peritación de aseguradora) y extrae sus datos.
Reglas:
- matricula: sin espacios ni guiones (p.ej. "1834KZK").
- marca y modelo: del dato "VEHÍCULO" o similar (p.ej. "SEAT ARONA 2018 5P STYLE" -> marca "SEAT", modelo "ARONA 2018 5P STYLE").
- kilometros: número entero, sin separador de miles (44.814 -> 44814).
- bastidor: número de bastidor / VIN si aparece ("Nº BASTIDOR", "VIN", "CHASIS"); suele tener 17 caracteres alfanuméricos.
- numeroSiniestro: la referencia del siniestro/expediente tal como aparece (p.ej. "896.945 / 2026 - AP").
- compania: la aseguradora que emite el documento. Si el nombre comercial no aparece directamente, identifícala por el membrete, el pie de página (registro mercantil, NIF, dirección) o el formato del documento.
- compromiso: true solo si el documento indica explícitamente compromiso de reparación (el taller se queda la reparación). Si no aparece o hay duda, omítelo.
- fechaSiniestro: la fecha de ocurrencia ("FECHA SINIESTRO"), NO la fecha de emisión del documento ni la de apertura. Formato YYYY-MM-DD.
- secciones[]: agrupa las operaciones por imputaciones/grupos de trabajo tal como vienen en el documento (p.ej. "Chapa aleta delantera derecha", "Pintura paragolpes trasero"). Si no hay agrupación clara, usa una única sección con el tipo de trabajo general.
- operaciones[].tipo: "sustitucion" si se cambia una pieza/recambio; "reparacion" para mano de obra, pintura o reparaciones.
- Si una pieza y su mano de obra de sustitución vienen por separado, súmalos en la operación de la pieza.
- importe: importe total de la operación en euros, numérico sin símbolo de moneda ni separador de miles. No inventes importes: si no se lee, pon 0.
- Si el documento trae un resumen por conceptos (mano de obra de reparaciones, mano de obra de pintura, material de pintura...) con totales, y las operaciones individuales no tienen importe claro, usa ese resumen como operaciones.
- No uses Markdown. No inventes datos: si un campo no aparece, omítelo.`;

// Lee una valoración de siniestro (PDF o imagen) y devuelve las secciones
// con sus operaciones e importes, listas para precargar una valoración.
export async function extraerValoracion(fichero) {
  return generarJson(fichero, PROMPT_VALORACION, esquemaValoracion, revisarValoracion);
}

// --- Facturas de energía (luz y gas) ---

const esquemaFacturaEnergia = {
  type: "OBJECT",
  properties: {
    cups: { type: "STRING", description: "Código CUPS completo, sin espacios ni guiones (empieza por ES)" },
    tipo: { type: "STRING", enum: ["luz", "gas"] },
    titular: {
      type: "OBJECT",
      description: "Cliente titular del suministro (a quien va dirigida la factura)",
      properties: {
        nombre: { type: "STRING" },
        nif: { type: "STRING" },
        calle: { type: "STRING" },
        cp: { type: "STRING" },
        ciudad: { type: "STRING" },
        provincia: { type: "STRING" },
      },
      required: ["nombre"],
    },
    comercializadora: {
      type: "OBJECT",
      description: "Empresa que emite la factura y cobra la energía",
      properties: {
        nombre: { type: "STRING" },
        nif: { type: "STRING" },
        calle: { type: "STRING" },
        cp: { type: "STRING" },
        ciudad: { type: "STRING" },
        telefono: { type: "STRING" },
        email: { type: "STRING" },
      },
      required: ["nombre"],
    },
    direccionSuministro: {
      type: "OBJECT",
      description: "Dirección del punto de suministro (donde está el contador); puede diferir de la del titular",
      properties: {
        calle: { type: "STRING" },
        cp: { type: "STRING" },
        ciudad: { type: "STRING" },
        provincia: { type: "STRING" },
      },
    },
    tarifa: { type: "STRING", description: "Tarifa de acceso (2.0TD, 3.0TD...) o peaje de gas (3.1, 3.2, 3.3, 3.4)" },
    potenciaPunta: { type: "NUMBER", description: "Potencia contratada en punta/franja 1, en kW (solo luz)" },
    potenciaValle: { type: "NUMBER", description: "Potencia contratada valle o P2, en kW (solo tarifas de dos periodos de potencia)" },
    potenciasPorPeriodo: {
      type: "ARRAY",
      description: "Potencias contratadas en kW en tarifas eléctricas de seis periodos (p. ej. 3.0TD o 6.1TD)",
      items: {
        type: "OBJECT",
        properties: {
          periodo: { type: "STRING", enum: ["P1", "P2", "P3", "P4", "P5", "P6"] },
          kw: { type: "NUMBER", description: "Potencia contratada en kW para ese periodo" },
        },
        required: ["periodo", "kw"],
      },
    },
    consumoPeriodo: { type: "NUMBER", description: "Consumo facturado en el periodo, en kWh" },
    diasPeriodo: { type: "INTEGER", description: "Número de días del periodo de facturación completo, si está impreso" },
    preciosEnergia: {
      type: "ARRAY",
      description: "Precios unitarios del término variable de energía facturado, en EUR/kWh",
      items: {
        type: "OBJECT",
        properties: {
          tramo: { type: "STRING", description: "Tramo o etiqueta impresa; 'Único' si hay una sola tarifa sin tramos" },
          precio: { type: "NUMBER", description: "Precio unitario en EUR/kWh" },
        },
        required: ["tramo", "precio"],
      },
    },
    facturaDetalle: {
      type: "OBJECT",
      description: "Desglose de la factura eléctrica. Omite campos no impresos.",
      properties: {
        ...Object.fromEntries(Object.entries(CAMPOS_FACTURA).map(([campo, description]) => [campo, { type: "NUMBER", description }])),
        ...Object.fromEntries(Object.entries(LINEAS_FACTURA).map(([seccion, campos]) => [seccion, {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              tramo: { type: "STRING", description: "Periodo impreso P1–P6 (o su nombre), con subperiodo si cambia el precio; para otros, concepto impreso" },
              importe: { type: "NUMBER", description: "Importe impreso de la línea, en euros, con su signo" },
              ...Object.fromEntries(Object.entries(campos).map(([campo, description]) => [campo, { type: campo === "dias" ? "INTEGER" : "NUMBER", description }])),
            },
            required: ["tramo"],
          },
        }])),
      },
    },
    importeTerminoEnergia: { type: "NUMBER", description: "Subtotal facturado en euros por el consumo de energía, sin impuestos" },
    consumoAnual: { type: "NUMBER", description: "Consumo anual en kWh si la factura lo indica; si no, se estima" },
    periodoDesde: { type: "STRING", description: "Inicio del periodo facturado, YYYY-MM-DD" },
    periodoHasta: { type: "STRING", description: "Fin del periodo facturado, YYYY-MM-DD" },
    importeTotal: { type: "NUMBER", description: "Importe total de la factura en euros" },
    confianza: { type: "NUMBER", description: "De 0 (ilegible) a 1 (perfecta)" },
  },
  required: ["cups", "tipo", "titular", "comercializadora", "confianza"],
};

const PROMPT_ENERGIA = `Analiza la factura de LUZ o GAS adjunta (empresa española) y extrae sus datos para dar de alta el punto de suministro.
Reglas:
- cups: el código CUPS completo, SIN espacios ni guiones, en mayúsculas (empieza por ES y suele tener 20-22 caracteres). Es el dato más importante: verifícalo carácter a carácter.
- tipo: "luz" si es una factura de electricidad (habrá potencia en kW, tarifa 2.0TD/3.0TD...); "gas" si es de gas natural (peaje 3.1-3.4, consumo en kWh de gas).
- titular: el CLIENTE al que va dirigida la factura (nombre y NIF tal como aparecen, normalmente arriba o en "Titular"/"Cliente"). NO lo confundas con la comercializadora emisora.
- comercializadora: la empresa que EMITE la factura y cobra. Usa el nombre o marca impresa para identificarla. Busca su NIF/CIF y, si están impresos, su domicilio, código postal, localidad, teléfono y correo en la cabecera o el pie legal (también en márgenes verticales). Si hay varios contactos, usa prioritariamente «ATENCIÓN AL CLIENTE / RECLAMACIONES»; no uses el teléfono de averías de la distribuidora ni un contacto exclusivo de protección de datos. No copies datos del titular, la distribuidora ni el banco. Omite cualquier dato ilegible o ausente.
- direccionSuministro: la dirección del inmueble donde está el contador ("Dirección del suministro", "Punto de suministro", "Dirección de envío"). No copies la dirección del contador a titular salvo que el documento la identifique también como su dirección. En titular registra solo la dirección fiscal, postal o de facturación claramente atribuida al titular; si no figura, deja esos campos vacíos.
- tarifa: la tarifa de acceso de luz (2.0TD, 3.0TD, 6.1TD...) o el peaje de gas (3.1, 3.2, 3.3, 3.4).
- Potencia contratada: busca los kW contratados en los datos del contrato o el desglose del término de potencia, no la potencia máxima demandada ni los precios en €/kW·día. Para 2.0TD, usa potenciaPunta (P1) y potenciaValle (P2); repite el valor solo si el documento indica que es común a ambos. En 3.0TD, 6.xTD o si aparecen más de dos periodos de potencia, usa potenciasPorPeriodo con la etiqueta P1–P6 exacta de cada valor. Si falta un periodo, omítelo: no desplaces valores ni rellenes huecos. No devuelvas potencias para gas.
- consumoPeriodo: los kWh consumidos en el periodo de esta factura. diasPeriodo: el número de días impreso para el periodo completo; no uses los días de un subperiodo ni los del plazo de pago. Si no está impreso, omite diasPeriodo, pero extrae ambas fechas de facturación si figuran.
- Busca el desglose en todas las páginas. preciosEnergia: toma el precio unitario del consumo facturado en €/kWh. Conserva decimales y tramos (P1–P6, punta/llano/valle) o cambios de precio entre subperiodos; usa «Único» solo si hay un precio sin tramos. Convierte céntimos a euros si procede. No uses el precio de potencia (€/kW·día), la cuota fija de gas ni el total de factura dividido por kWh. No inventes precios ni sumes componentes unitarios que no estén consolidados en la factura.
- importeTerminoEnergia: lee el subtotal de energía consumida (término variable, antes de impuestos, sin potencia, cuota fija, alquiler ni servicios). Si no hay subtotal, suma solo los importes en euros de las líneas de consumo cuando el desglose esté completo y sea inequívoco. Si no se puede identificar, omítelo.
- Para luz, extrae facturaDetalle en secciones: potencia (kW facturados, días de cada línea, €/kW·día e importe), energia (kWh, €/kWh e importe), red (solo si el coste de red se factura aparte; no lo dupliques si ya está incluido en energía). Mantén todos los decimales, las etiquetas de periodo y las líneas repetidas de distintos subperiodos; no añadas P1–P6 que no se facturen. No uses las lecturas de contador o líneas meramente informativas como cargos adicionales.
- Lee por separado los subtotales, reactiva, excesos, base, porcentaje e importe del impuesto eléctrico, alquiler, base imponible, IVA y total. En facturaDetalle.otrosCargos incluye solo cargos o descuentos distintos de los conceptos anteriores que formen parte de la base, respetando su signo; usa exactamente la propiedad otrosCargos, no otros. No copies subtotales como si fueran líneas. Omite todo dato que falte o no se pueda leer; no infieras un cero ni un precio dividiendo importes. No rellenes facturaDetalle para gas.
- consumoAnual: el consumo anual en kWh si la factura lo muestra ("consumo anual estimado", histórico); si no aparece, estímalo: consumoPeriodo × 365 / diasPeriodo.
- importeTotal: el total a pagar en euros, numérico.
- Fechas en YYYY-MM-DD.
- No inventes datos: si un campo no aparece, omítelo.
- confianza: tu seguridad global en la extracción (0 = ilegible, 1 = perfecta).`;

// Lee una factura de luz o gas y devuelve los datos del suministro listos
// para el modal de verificación (nada se crea sin confirmación del usuario).
// La lectura confunde a veces la letra O con el cero (y la I con el 1) en el CUPS.
// Estructura: ES + 16 dígitos + 2 letras de control (+ 1 dígito y 1 letra de frontera).
export function corregirCupsLeido(cups) {
  const limpio = String(cups ?? "").replace(/[\s-]/g, "").toUpperCase();
  if (!/^ES[0-9A-Z]{18}([0-9A-Z]{2})?$/.test(limpio)) return cups;
  const aDigito = (c) => (c === "O" ? "0" : c === "I" ? "1" : c);
  const aLetra = (c) => (c === "0" ? "O" : c === "1" ? "I" : c);
  const cuerpo = [...limpio];
  for (let i = 2; i < 18; i++) cuerpo[i] = aDigito(cuerpo[i]);
  for (let i = 18; i < 20; i++) cuerpo[i] = aLetra(cuerpo[i]);
  if (cuerpo.length === 22) {
    cuerpo[20] = aDigito(cuerpo[20]);
    cuerpo[21] = aLetra(cuerpo[21]);
  }
  return cuerpo.join("");
}

export async function extraerFacturaEnergia(fichero) {
  const resultado = await generarJson(fichero, PROMPT_ENERGIA, esquemaFacturaEnergia, revisarFacturaEnergia);
  if (resultado?.cups) resultado.cups = corregirCupsLeido(resultado.cups);
  const detalle = resultado?.facturaDetalle;
  if (detalle && !Array.isArray(detalle.otrosCargos) && Array.isArray(detalle.otros)) {
    detalle.otrosCargos = detalle.otros;
  }
  return resultado;
}

// --- Campañas de precios de comercializadoras ---

const esquemaCampanaPrecios = {
  type: "OBJECT",
  properties: {
    comercializadora: { type: "STRING", description: "Nombre de la comercializadora que ofrece la campaña" },
    tipo: { type: "STRING", enum: ["luz", "gas"] },
    nombreCampana: { type: "STRING", description: "Nombre comercial de la campaña o tarifa ofertada" },
    tarifa: { type: "STRING", description: "Tarifa de acceso (2.0TD, 3.0TD...) o peaje de gas (3.1, 3.2...)" },
    vigenciaDesde: { type: "STRING", description: "Inicio de la vigencia de la campaña, YYYY-MM-DD" },
    vigenciaHasta: { type: "STRING", description: "Fin de la vigencia de la campaña, YYYY-MM-DD" },
    energiaUnica: { type: "NUMBER", description: "Precio único del término de energía en €/kWh (si la campaña no discrimina por tramos)" },
    energiaPunta: { type: "NUMBER", description: "€/kWh del término de energía en punta (P1)" },
    energiaLlano: { type: "NUMBER", description: "€/kWh del término de energía en llano (P2)" },
    energiaValle: { type: "NUMBER", description: "€/kWh del término de energía en valle (P3 o valle)" },
    potenciaPunta: { type: "NUMBER", description: "Precio del término de potencia en punta, en la unidad que indique potenciaUnidad" },
    potenciaValle: { type: "NUMBER", description: "Precio del término de potencia en valle, en la unidad que indique potenciaUnidad" },
    potenciaUnidad: { type: "STRING", enum: ["dia", "ano"], description: "Unidad de los precios de potencia: dia = €/kW·día, ano = €/kW·año" },
    mantenimientoMensual: { type: "NUMBER", description: "Cuota o mantenimiento en €/mes si la campaña lo tiene" },
    descuento: { type: "STRING", description: "Descuentos y condiciones promocionales, resumidos" },
    confianza: { type: "NUMBER", description: "De 0 (ilegible) a 1 (perfecta)" },
  },
  required: ["comercializadora", "tipo", "confianza"],
};

const PROMPT_CAMPANA = `Analiza el documento adjunto: es una CAMPAÑA DE PRECIOS de una comercializadora española de luz o gas (la "tarifa" que ofrece a sus agentes o clientes), normalmente un PDF con tablas de precios.
Reglas:
- comercializadora: la empresa que ofrece la campaña (membrete o pie del documento).
- tipo: "luz" si es electricidad (habrá término de energía en €/kWh y de potencia en €/kW), "gas" si es gas natural (solo energía).
- nombreCampana: el nombre comercial de la oferta si aparece ("Plan Estable", "Tarifa Verano 2027"...).
- tarifa: la tarifa de acceso a la que aplica (2.0TD, 3.0TD...) o el peaje de gas (3.1, 3.2...).
- vigenciaDesde/vigenciaHasta: las fechas de vigencia de la campaña si se indican ("válida del 01/10/2026 al 31/12/2026"). Formato YYYY-MM-DD.
- Energía: si la campaña tiene UN solo precio de energía, ponlo en energiaUnica. Si discrimina por tramos horarios (punta/llano/valle o P1/P2/P3), reparte los precios en energiaPunta/energiaLlano/energiaValle. Los precios SIEMPRE en €/kWh, con punto decimal (0,1432 €/kWh -> 0.1432). Ojo: si el precio viene en céntimos de €/kWh (14,32 cts), conviértelo (0.1432).
- potenciaPunta/potenciaValle: el término de potencia, en la unidad EXACTA en que viene impreso. Si está en €/kW·día (lo habitual), pon los números tal cual y potenciaUnidad = "dia"; si está en €/kW·año, potenciaUnidad = "ano". Si solo hay un precio de potencia, ponlo en potenciaPunta.
- IMPORTANTE: no confundas el término de energía (€/kWh) con el de potencia (€/kW·día o €/kW·año): son líneas distintas de la tabla.
- mantenimientoMensual: la cuota fija mensual en €/mes si la tiene ("cuota de mantenimiento", "servicio", "alquiler de contador"...). Si no hay, omítelo.
- descuento: resume los descuentos y promociones ("15 % de descuento sobre el término de energía durante 12 meses", "regalo de X €"...). Si no hay, omítelo.
- No inventes datos: si un campo no aparece en el documento, omítelo. Si hay varias campañas o tarifas en el documento, extrae la PRINCIPAL (la primera o la más destacada).
- confianza: tu seguridad global en la extracción (0 = ilegible, 1 = perfecta).`;

// Lee una campaña de precios (PDF, foto o captura) y devuelve los términos
// listos para el modal de revisión. La campaña nace siempre "pendiente":
// nada se publica sin que el usuario lo confirme.
export async function extraerCampanaPrecios(fichero) {
  return generarJson(fichero, PROMPT_CAMPANA, esquemaCampanaPrecios, revisarCampanaPrecios);
}

// --- Autofacturas (facturación por el destinatario) ---

const esquemaAutofactura = {
  type: "OBJECT",
  properties: {
    contraparte: {
      type: "OBJECT",
      description: "Empresa que emitió el documento (comercializadora de energía, operador de móvil...) y a cuya cuenta va la liquidación",
      properties: {
        nombre: { type: "STRING" },
        nif: { type: "STRING" },
      },
      required: ["nombre"],
    },
    numeroDocumento: { type: "STRING" },
    fecha: { type: "STRING", description: "Fecha de emisión del documento, formato YYYY-MM-DD" },
    fechaVencimiento: {
      type: "STRING",
      description:
        "Fecha de vencimiento del pago impresa en el documento ('vencimiento', 'páguese antes del'...), formato YYYY-MM-DD. Si no la indica, omítela",
    },
    concepto: {
      type: "STRING",
      description: "Resumen corto de lo que liquidan: comisiones de altas de luz de marzo, comisiones de móvil del 2T...",
    },
    baseImponible: { type: "NUMBER" },
    cuotaIva: { type: "NUMBER" },
    ivaPorcentaje: { type: "NUMBER", description: "Porcentaje de IVA aplicado: 21, 10, 4 o 0" },
    total: { type: "NUMBER" },
    divisa: { type: "STRING", enum: ["EUR", "USD", "OTRA"] },
    confianza: { type: "NUMBER", description: "De 0 (ilegible) a 1 (perfecta)" },
  },
  required: ["contraparte", "total", "confianza"],
};

const PROMPT_AUTOFACTURA = `Analiza el documento adjunto: es una AUTOFACTURA o LIQUIDACIÓN de comisiones que una empresa española recibe de una comercializadora de energía o de un operador de telefonía (facturación por el destinatario: el destinatario se factura a sí mismo las comisiones que la otra empresa le liquida).
Reglas:
- contraparte: la empresa QUE EMITE el documento y paga las comisiones (membrete, pie con registro mercantil). NO la confundas con el destinatario (la empresa que recibe la liquidación y a cuyo nombre suele ir el documento).
- numeroDocumento: el número de factura/liquidación impreso. Cópialo EXACTAMENTE, carácter a carácter. Los números mezclan cifras y letras (p. ej. FS-26-1-01 o 5569-26-00001): distingue con mucho cuidado el cero (0) de la letra O mayúscula, y el uno (1) de las letras I, l y L. Si el PDF tiene texto seleccionable, copia el número del TEXTO REAL del documento.
- fecha: la fecha de emisión del documento. fechaVencimiento: SOLO si el documento imprime una fecha límite de pago; nunca la inventes.
- concepto: resume en una frase corta qué liquidan (mes y tipo de comisión si se indica).
- Importes numéricos con punto decimal, sin símbolo de moneda ni separador de miles. baseImponible, cuotaIva y total deben cuadrar entre sí (total = base + IVA).
- ivaPorcentaje como número (21, 10, 4 o 0).
- divisa: la moneda de TODOS los importes (en autofacturas españolas es EUR).
- confianza: tu seguridad global en la extracción (0 = ilegible, 1 = perfecta).
- No inventes datos: si un campo no aparece en el documento, omítelo.`;

// Lee una autofactura y devuelve los datos listos para el borrador de
// revisión. La autofactura nace en borrador: nada se contabiliza hasta que
// el usuario la valida.
export async function extraerAutofactura(fichero) {
  const extraccion = await generarJson(fichero, PROMPT_AUTOFACTURA, esquemaAutofactura, revisarAutofactura);
  await afinarNumeroConTextoPdf(fichero, extraccion);
  return extraccion;
}
