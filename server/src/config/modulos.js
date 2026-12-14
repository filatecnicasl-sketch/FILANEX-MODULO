/**
 * Catálogo de sistemas de FILANEX.
 * El núcleo de facturación siempre está activo; cada sistema se activa por
 * empresa (licencia). Los no disponibles se muestran como "próximamente".
 */
export const MODULOS = {
  taller: {
    nombre: "Taller",
    descripcion: "Chapa, pintura y mecánica: vehículos, órdenes de trabajo y recepción exprés.",
    disponible: true,
  },
  telefonia: {
    nombre: "Telefonía",
    descripcion: "Centralita IP (handSIP): identificación de llamadas, historial y click-to-call.",
    disponible: true,
  },
  servicio: {
    nombre: "Servicio Técnico",
    descripcion: "SAT de informática y electrónica: aparatos, órdenes de reparación y recepción digital, en tienda o a domicilio.",
    disponible: true,
  },
  asesoria: {
    nombre: "Asesoría",
    descripcion: "Despacho profesional: cartera de clientes, documentación con OCR, bandeja de revisión, libros de IVA y calendario fiscal.",
    disponible: true,
  },
  tpv: {
    nombre: "TPV",
    descripcion: "Terminal punto de venta táctil: tickets con VeriFactu, caja con arqueo y devoluciones.",
    disponible: true,
  },
  energia: {
    nombre: "Energía",
    descripcion: "Canal directo de comercializadoras: suministros (CUPS) de luz y gas, trámites, comisiones y estudios de ahorro.",
    disponible: true,
  },
  asistente: {
    nombre: "Nexo (Asistente IA)",
    descripcion: "Nexo, el asistente con inteligencia artificial: explica cómo hacer cualquier cosa, conoce la configuración de la empresa y guía paso a paso con enlaces directos.",
    disponible: true,
  },
  logistica: {
    nombre: "Logística",
    descripcion: "Rutas, portes y seguimiento de envíos.",
    disponible: false,
  },
  cristaleria: {
    nombre: "Cristalería",
    descripcion: "Medidas, cortes y presupuestos a medida.",
    disponible: false,
  },
  carpinteria: {
    nombre: "Carpintería",
    descripcion: "Trabajos a medida, materiales y fabricación.",
    disponible: true,
  },
};

export const MODULOS_ACTIVABLES = Object.entries(MODULOS)
  .filter(([, m]) => m.disponible)
  .map(([k]) => k);

/** Middleware: exige que la empresa tenga el sistema activo. */
export function requiereModulo(clave) {
  return async (req, res, next) => {
    try {
      const { default: Empresa } = await import("../models/Empresa.js");
      const empresa = await Empresa.findOne().lean();
      if (!empresa) return res.status(500).json({ error: "No hay empresa configurada" });
      if (!(empresa.modulos ?? []).includes(clave)) {
        return res.status(403).json({
          error: `El sistema "${MODULOS[clave]?.nombre ?? clave}" no está activado en esta instalación`,
        });
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
