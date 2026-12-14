// Sesión: token JWT en sessionStorage por pestaña. Cada pestaña del navegador
// es independiente, por lo que se puede tener admin en una y demo en otra sin
// que se mezclen llamadas, facturas ni ningún dato.
//
// Wrapper global de fetch que añade Authorization a /api y gestiona la cola
// offline.
import { reglaOffline } from "./rutasOffline.js";
import { encolar } from "./colaOffline.js";

export const demoEnergia = import.meta.env?.VITE_DEMO_ENERGIA === "true";
const CLAVE_TOKEN = demoEnergia ? "filanex-demo-energia-token" : "filanex-token";
// Copia persistente del token, SOLO para poder abrir la app sin internet.
// En condiciones normales manda sessionStorage (sesiones independientes por
// pestaña); la copia se usa únicamente si la pestaña es nueva y no hay red.
const CLAVE_TOKEN_OFFLINE = "filanex-token-offline";
// Sesión persistente (opción "Mantener sesión iniciada"): pensada para el
// móvil o tablet propio. Manda sobre sessionStorage si existe.
const CLAVE_TOKEN_RECORDAR = "filanex-token-recordar";
// Modo soporte: mientras un superadmin trabaja dentro de la empresa de un
// cliente, aquí queda su token de plataforma para poder volver (por pestaña).
const CLAVE_TOKEN_SOPORTE = "filanex-token-superadmin";

function getStorage() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function getLocal() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function obtenerToken() {
  const enPestana = getStorage()?.getItem(CLAVE_TOKEN);
  if (enPestana || demoEnergia) return enPestana ?? null;
  // Sesión persistente: el usuario marcó "Mantener sesión iniciada"
  // (típico del móvil). Se recupera en cualquier pestaña o apertura de la app.
  const recordada = getLocal()?.getItem(CLAVE_TOKEN_RECORDAR);
  if (recordada) {
    getStorage()?.setItem(CLAVE_TOKEN, recordada);
    return recordada;
  }
  // Sin sesión en esta pestaña y sin internet: recuperamos la última sesión
  // del equipo para que la app abra offline (no se puede hacer login sin red).
  if (navigator.onLine) return null;
  const copia = getLocal()?.getItem(CLAVE_TOKEN_OFFLINE);
  if (copia) getStorage()?.setItem(CLAVE_TOKEN, copia);
  return copia ?? null;
}

// Decodifica el payload del JWT sin verificar firma (el backend ya la verifica).
export function payloadToken() {
  const token = obtenerToken();
  if (!token) return null;
  try {
    const cuerpo = token.split(".")[1];
    if (!cuerpo) return null;
    return JSON.parse(atob(cuerpo.replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return null;
  }
}

export function rolUsuario() {
  return payloadToken()?.rol || null;
}

export function esAdmin() {
  return rolUsuario() === "admin";
}

export function esSuperAdmin() {
  return !!payloadToken()?.superadmin;
}

export function guardarToken(token, recordar = false) {
  getStorage()?.setItem(CLAVE_TOKEN, token);
  if (demoEnergia) return;
  getLocal()?.setItem(CLAVE_TOKEN_OFFLINE, token);
  if (recordar) {
    getLocal()?.setItem(CLAVE_TOKEN_RECORDAR, token);
  } else {
    getLocal()?.removeItem(CLAVE_TOKEN_RECORDAR);
  }
}

export function cerrarSesion() {
  getStorage()?.removeItem(CLAVE_TOKEN);
  getStorage()?.removeItem(CLAVE_TOKEN_SOPORTE);
  getLocal()?.removeItem(CLAVE_TOKEN_OFFLINE);
  getLocal()?.removeItem(CLAVE_TOKEN_RECORDAR);
  location.reload();
}

// ---------- Modo soporte (superadmin dentro de la empresa de un cliente) ----------
// El token de soporte lleva la marca "soportePara" con el nombre de la empresa.
// La sesión "recordada" del superadmin no se toca: la de soporte nunca se
// persiste como sesión del equipo.

export function enModoSoporte() {
  return Boolean(getStorage()?.getItem(CLAVE_TOKEN_SOPORTE)) && Boolean(payloadToken()?.soportePara);
}

export function empresaSoporte() {
  return payloadToken()?.soportePara ?? null;
}

export function entrarComoSoporte(tokenSoporte) {
  const actual = obtenerToken();
  if (actual) getStorage()?.setItem(CLAVE_TOKEN_SOPORTE, actual);
  getStorage()?.setItem(CLAVE_TOKEN, tokenSoporte);
  getLocal()?.setItem(CLAVE_TOKEN_OFFLINE, tokenSoporte);
  location.href = "/";
}

export function salirDeSoporte() {
  const superior = getStorage()?.getItem(CLAVE_TOKEN_SOPORTE);
  if (!superior) return cerrarSesion();
  getStorage()?.removeItem(CLAVE_TOKEN_SOPORTE);
  getStorage()?.setItem(CLAVE_TOKEN, superior);
  getLocal()?.setItem(CLAVE_TOKEN_OFFLINE, superior);
  location.href = "/admin";
}

// URL de la API lista para abrir en una ventana nueva (impresión de tickets,
// PDFs...). window.open no puede mandar la cabecera Authorization, así que el
// token viaja como ?sesion=, que el backend ya acepta.
export function urlApiConSesion(url) {
  const token = obtenerToken();
  if (!token) return url;
  return `${url}${url.includes("?") ? "&" : "?"}sesion=${encodeURIComponent(token)}`;
}

// Saca el cuerpo de la petición en algo que se pueda guardar en IndexedDB.
async function extraerCuerpo(opciones) {
  const cuerpo = opciones?.body;
  if (!cuerpo) return { datos: null, ficheros: [] };
  if (typeof FormData !== "undefined" && cuerpo instanceof FormData) {
    const datos = {};
    const ficheros = [];
    for (const [campo, valor] of cuerpo.entries()) {
      if (typeof File !== "undefined" && valor instanceof File) {
        ficheros.push({ campo, blob: valor.slice(0, valor.size, valor.type), nombre: valor.name || "foto.jpg" });
      } else if (typeof Blob !== "undefined" && valor instanceof Blob) {
        ficheros.push({ campo, blob: valor, nombre: "foto.jpg" });
      } else {
        datos[campo] = valor;
      }
    }
    return { datos: Object.keys(datos).length ? datos : null, ficheros };
  }
  if (typeof cuerpo === "string") {
    try {
      return { datos: JSON.parse(cuerpo), ficheros: [] };
    } catch {
      return { datos: null, ficheros: [] };
    }
  }
  return { datos: null, ficheros: [] };
}

function respuestaJson(datos, estado = 202) {
  return new Response(JSON.stringify(datos), {
    status: estado,
    headers: { "Content-Type": "application/json", "X-Filanex-Cola": "1" },
  });
}

// Instala el wrapper una sola vez, antes de renderizar la app.
export function instalarFetchConSesion() {
  if (window.__fetchConSesion) return;
  window.__fetchConSesion = true;
  const nativo = window.fetch.bind(window);
  window.fetch = async (recurso, opciones = {}) => {
    const url = typeof recurso === "string" ? recurso : recurso?.url ?? "";
    const metodo = String(opciones.method ?? (typeof recurso === "object" ? recurso.method : "") ?? "GET").toUpperCase();
    const token = obtenerToken();
    if (token && url.startsWith("/api")) {
      const headers = new Headers(opciones.headers ?? (typeof recurso === "object" ? recurso.headers : undefined));
      if (!headers.has("Authorization")) headers.set("Authorization", `Bearer ${token}`);
      opciones = { ...opciones, headers };
    }

    try {
      const resp = await nativo(recurso, opciones);
      // Sesión caducada o inválida: fuera el token y a la pantalla de login.
      if (resp.status === 401 && url.startsWith("/api/") && !url.startsWith("/api/auth/") &&
          token && token === obtenerToken() && opciones.headers?.get("Authorization") === `Bearer ${token}`) {
        cerrarSesion();
      }
      return resp;
    } catch (error) {
      // Sin red. Los envíos de la propia cola vuelven a fallar hacia arriba;
      // ella ya sabe qué hacer.
      if (demoEnergia) throw new Error("No se pudo conectar con DemoTotal. Comprueba la conexión e inténtalo de nuevo.");
      if (opciones.__cola || metodo === "GET" || !url.startsWith("/api")) throw error;

      const regla = reglaOffline(metodo, url);
      if (!regla) {
        throw new Error("Sin conexión: esta operación necesita internet. Inténtalo cuando vuelva la red.");
      }

      const { datos, ficheros } = await extraerCuerpo(opciones);
      const sintetica = await encolar({ metodo, url, cuerpo: datos, ficheros, regla });
      return respuestaJson(sintetica);
    }
  };
}
