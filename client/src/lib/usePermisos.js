import { useEffect, useState } from "react";
import { obtenerToken, payloadToken } from "./sesion.js";

const enCurso = new Map();

export function cargarPermisos() {
  const token = obtenerToken();
  if (!token) return Promise.resolve([]);
  if (!enCurso.has(token)) {
    const sesion = payloadToken();
    enCurso.set(token, fetch("/api/auth/me", { cache: "no-store", signal: AbortSignal.timeout(8000) })
      .then(async (respuesta) => {
        if (!respuesta.ok) return [];
        const datos = await respuesta.json();
        return datos.permisos === null || Array.isArray(datos.permisos) ? datos.permisos : [];
      })
      .catch(() => !navigator.onLine && sesion?.rol === "admin" ? null : [])
      .finally(() => enCurso.delete(token)));
  }
  return enCurso.get(token);
}

export function usePermisos() {
  const [permisos, setPermisos] = useState(undefined);
  useEffect(() => {
    let activo = true;
    function actualizar() {
      cargarPermisos().then((resultado) => {
        if (activo) setPermisos(resultado);
      });
    }
    actualizar();
    window.addEventListener("focus", actualizar);
    window.addEventListener("online", actualizar);
    const intervalo = window.setInterval(actualizar, 30000);
    return () => {
      activo = false;
      window.clearInterval(intervalo);
      window.removeEventListener("focus", actualizar);
      window.removeEventListener("online", actualizar);
    };
  }, []);
  return permisos;
}
