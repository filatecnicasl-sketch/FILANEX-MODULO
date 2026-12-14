// Secciones del programa que el administrador puede permitir o no a cada
// usuario. Debe coincidir con server/src/config/permisos.js (que es quien
// realmente lo hace cumplir; aquí solo se ocultan menús y pantallas).

export const AREAS = [
  { clave: "tesoreria", etiqueta: "Tesorería" },
  { clave: "articulos", etiqueta: "Artículos" },
  { clave: "agenda", etiqueta: "Agenda" },
  { clave: "compras", etiqueta: "Compras" },
  { clave: "ventas", etiqueta: "Ventas (clientes, presupuestos, albaranes, facturas)" },
  { clave: "informes", etiqueta: "Informes" },
  { clave: "taller", etiqueta: "Taller", modulo: true },
  { clave: "carpinteria", etiqueta: "Carpintería", modulo: true },
  { clave: "servicio", etiqueta: "Servicio técnico", modulo: true },
  { clave: "telefonia", etiqueta: "Telefonía", modulo: true },
  { clave: "asesoria", etiqueta: "Asesoría", modulo: true },
  { clave: "tpv", etiqueta: "TPV", modulo: true },
  { clave: "energia", etiqueta: "Energía", modulo: true },
  { clave: "asistente", etiqueta: "Asistente Nexo", modulo: true },
];

// Áreas que se pueden marcar en una empresa: las básicas y los módulos activos.
export function areasDisponibles(modulos = []) {
  return AREAS.filter((a) => !a.modulo || modulos.includes(a.clave));
}

const PREFIJOS = [
  ["/tesoreria", "tesoreria"],
  ["/articulos", "articulos"],
  ["/agenda", "agenda"],
  ["/proveedores", "compras"],
  ["/compras", "compras"],
  ["/clientes", "ventas"],
  ["/presupuestos", "ventas"],
  ["/albaranes", "ventas"],
  ["/ventas", "ventas"],
  ["/recurrencias", "ventas"],
  ["/informes", "informes"],
  ["/carpinteria", "carpinteria"],
  ["/taller", "taller"],
  ["/servicio", "servicio"],
  ["/telefonia", "telefonia"],
  ["/asesoria", "asesoria"],
  ["/tpv", "tpv"],
  ["/energia", "energia"],
];

// Siempre accesibles para cualquier usuario con sesión.
const LIBRES = ["/ayuda", "/novedades", "/legal"];

const empieza = (ruta, base) => ruta === base || ruta.startsWith(`${base}/`);

// Área a la que pertenece una ruta de pantalla; "libre" o "restringida"
// (ajustes y administración, solo para administradores).
export function areaDeRuta(pathname) {
  if (LIBRES.some((b) => empieza(pathname, b))) return "libre";
  const par = PREFIJOS.find(([base]) => empieza(pathname, base));
  return par ? par[1] : "restringida";
}

const RUTA_INICIAL = {
  agenda: "/agenda",
  taller: "/taller",
  carpinteria: "/carpinteria",
  servicio: "/servicio",
  telefonia: "/telefonia",
  asesoria: "/asesoria",
  tpv: "/tpv",
  energia: "/energia",
  tesoreria: "/tesoreria",
  ventas: "/clientes",
  compras: "/proveedores",
  articulos: "/articulos",
  informes: "/informes/ventas",
};

// Primera pantalla a la que puede entrar un usuario limitado.
export function primeraRutaPermitida(permisos, modulos) {
  const habilitadas = modulos ? areasDisponibles(modulos).map(({ clave }) => clave) : Object.keys(RUTA_INICIAL);
  const clave = (permisos ?? []).find((c) => habilitadas.includes(c) && RUTA_INICIAL[c]);
  return clave ? RUTA_INICIAL[clave] : "/ayuda/general";
}

// permisos: null = sin restricciones; lista = áreas permitidas.
export function puedeVerRuta(permisos, pathname) {
  if (!Array.isArray(permisos)) return true;
  if (pathname === "/") return true; // la redirección inicial decide a dónde ir
  const area = areaDeRuta(pathname);
  if (area === "libre") return true;
  if (area === "restringida") return false;
  return permisos.includes(area);
}
