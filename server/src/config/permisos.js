// Permisos por usuario: el administrador marca a qué secciones del programa
// puede entrar cada usuario (rol "usuario"). Los administradores y el
// superadministrador no tienen restricciones.
//
// Si la cuenta no tiene lista de permisos (cuentas anteriores a este cambio)
// conserva el acceso que tenía hasta que el administrador la configure.
//
// La comprobación se hace en el servidor (no basta con ocultar el menú):
// cada ruta de la API pertenece a una sección y, para un usuario con la lista
// de permisos definida, lo que no esté permitido se rechaza con 403.

const LEER = ["GET", "HEAD"];
export const AREAS = {
  tesoreria: { etiqueta: "Tesorería", rutas: ["tesoreria", "remesas", "resumen"] },
  articulos: { etiqueta: "Artículos", rutas: ["articulos"] },
  agenda: { etiqueta: "Agenda", rutas: ["agenda"] },
  compras: {
    etiqueta: "Compras",
    rutas: ["proveedores", "facturas-compra", "pedidos-compra", "albaranes-compra", "presupuestos-compra", "gastos"],
  },
  ventas: {
    etiqueta: "Ventas",
    rutas: ["clientes", "facturas-venta", "presupuestos", "albaranes-venta", "recurrencias", "verifactu"],
  },
  informes: { etiqueta: "Informes", rutas: ["informes"] },
  taller: { etiqueta: "Taller", modulo: true, rutas: ["taller"] },
  carpinteria: { etiqueta: "Carpintería", modulo: true, rutas: ["carpinteria"] },
  servicio: { etiqueta: "Servicio técnico", modulo: true, rutas: ["servicio"] },
  telefonia: { etiqueta: "Telefonía", modulo: true, rutas: ["telefonia"] },
  asesoria: { etiqueta: "Asesoría", modulo: true, rutas: ["asesoria"] },
  tpv: { etiqueta: "TPV", modulo: true, rutas: ["tpv"] },
  energia: { etiqueta: "Energía", modulo: true, rutas: ["energia"] },
  asistente: { etiqueta: "Asistente Nexo", modulo: true, rutas: ["asistente"] },
};

export const CLAVES_AREAS = Object.keys(AREAS);

const TIPOS = new Map([
  ["factura-venta", "ventas"], ["presupuesto-venta", "ventas"], ["albaran-venta", "ventas"],
  ["parte-taller", "taller"], ["entrada-taller", "taller"], ["cita-taller", "taller"],
  ["contrato-cortesia", "taller"], ["parte-sat", "servicio"], ["entrada-sat", "servicio"],
]);

const AREA_DE_RUTA = new Map();
for (const [clave, { rutas }] of Object.entries(AREAS)) {
  for (const ruta of rutas) AREA_DE_RUTA.set(ruta, clave);
}

export function permisosValidos(lista) {
  if (!Array.isArray(lista)) return [];
  return [...new Set(lista.map(String))].filter((clave) => CLAVES_AREAS.includes(clave));
}

// ¿Está restringido? Solo los usuarios no administradores con lista definida.
export function tieneRestricciones(usuario) {
  if (!usuario || usuario.superadmin || usuario.rol === "admin") return false;
  return Array.isArray(usuario.permisos);
}

// ¿Puede este usuario hacer `metodo` sobre `ruta` (path dentro de /api)?
export function permiteArea(usuario, area) {
  return !tieneRestricciones(usuario) || usuario.permisos.includes(area);
}

export function puedeUsarRuta(usuario, metodo, ruta, consulta = {}) {
  if (!tieneRestricciones(usuario)) return true;
  const path = String(ruta ?? "").split("?")[0].toLowerCase().replace(/\/$/, "");
  const [, raiz, segundo, tercero, cuarto] = path.split("/");
  const verbo = String(metodo ?? "GET").toUpperCase();
  const leer = LEER.includes(verbo);
  const permisos = usuario.permisos;
  const area = AREA_DE_RUTA.get(raiz);
  if (raiz === "empresa") return path === "/empresa" && leer;
  if (raiz === "propuestas") return true;
  if (raiz === "notificaciones" && path === "/notificaciones" && leer) {
    return ["agenda", "tesoreria", "compras"].some((clave) => permisos.includes(clave));
  }
  if (permisos.includes("tesoreria")) {
    if (raiz === "facturas-venta" && ((leer && !segundo && consulta.pendientesCobro === "1") || (verbo === "POST" && tercero === "cobros" && !cuarto))) return true;
    if (raiz === "facturas-compra" && ((leer && !segundo && consulta.pendientesPago === "1") || (verbo === "POST" && tercero === "pagos" && !cuarto))) return true;
  }
  if (raiz === "documentos") return leer && permisos.includes(TIPOS.get(segundo));
  if (raiz === "formatos") return leer && ["default", "por-tipo"].includes(segundo)
    && !cuarto && permisos.includes(TIPOS.get(tercero));
  if (["taller", "servicio"].includes(raiz) && segundo === "ordenes" && cuarto === "facturar") {
    return permisos.includes(raiz) && permisos.includes("ventas");
  }
  if (raiz === "taller" && segundo === "operarios" && tercero === "informe") {
    return permisos.includes("taller") && permisos.includes("informes");
  }
  if (area && permisos.includes(area)) return true;
  if (raiz === "clientes") {
    return (leer && path === "/clientes" && permisos.some((clave) => ["taller", "carpinteria", "servicio", "energia", "tpv", "telefonia", "agenda"].includes(clave)))
      || (verbo === "POST" && path === "/clientes/rapido" && permisos.some((clave) => ["taller", "servicio", "carpinteria", "energia"].includes(clave)));
  }
  return raiz === "articulos" && leer && path === "/articulos"
    && permisos.some((clave) => ["taller", "servicio", "tpv", "ventas", "compras", "carpinteria"].includes(clave));
}

export function puedeLeerAdjunto(usuario, carpeta) {
  if (!tieneRestricciones(usuario) || carpeta === "logos") return true;
  const areas = {
    taller: ["taller"], servicio: ["servicio"], firmas: ["taller", "servicio"],
    extractos: ["tesoreria"], documentos: ["compras"], tickets: ["compras"],
    clientes: ["ventas"], carpinteria: ["carpinteria"],
  };
  return typeof carpeta === "string" && Object.hasOwn(areas, carpeta)
    && areas[carpeta].some((area) => permiteArea(usuario, area));
}

// Campos de la empresa que puede ver un usuario con restricciones.
const CAMPOS_EMPRESA_RESTRINGIDA = [
  "_id", "nombre", "nif", "telefono", "email", "direccion", "logoUrl", "moduloInicio",
  "modulos", "demo", "taller", "tpvTicket", "metodosPago",
];

export function empresaParaRestringido(empresa) {
  const reducida = {};
  for (const campo of CAMPOS_EMPRESA_RESTRINGIDA) {
    if (empresa?.[campo] !== undefined) reducida[campo] = empresa[campo];
  }
  return reducida;
}
