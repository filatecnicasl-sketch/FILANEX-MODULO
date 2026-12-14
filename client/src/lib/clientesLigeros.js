// Lista ligera de clientes compartida por todos los selectores del programa.
// Con carteras de miles de fichas, bajar la lista en cada pantalla hacía
// esperar en cada navegación: aquí se pide UNA vez y se reutiliza entre
// pantallas durante 3 minutos (o hasta que se crea/edita un cliente).

import { payloadToken } from "./sesion.js";

let cache = null;
let identidadCache = null;
let enCurso = null;
let version = 0;
const TTL = 3 * 60 * 1000;

export function cargarClientesLigeros() {
  const sesion = payloadToken();
  const identidad = JSON.stringify([sesion?.db, sesion?.t, sesion?.slug, sesion?.sub]);
  if (identidad !== identidadCache) {
    invalidarClientesLigeros();
    identidadCache = identidad;
  }
  if (cache && Date.now() - cache.momento < TTL) return Promise.resolve(cache.lista);
  if (enCurso) return enCurso;
  const solicitudVersion = version;
  enCurso = fetch("/api/clientes")
    .then((r) => {
      if (!r.ok) throw new Error("No se pudieron cargar los clientes");
      return r.json();
    })
    .then((lista) => {
      if (!Array.isArray(lista)) throw new Error("Lista de clientes no válida");
      const actual = payloadToken();
      if (JSON.stringify([actual?.db, actual?.t, actual?.slug, actual?.sub]) !== identidad) return cargarClientesLigeros();
      if (version !== solicitudVersion) return cargarClientesLigeros();
      cache = { lista, momento: Date.now() };
      return lista;
    })
    .catch(() => [])
    .finally(() => {
      if (version === solicitudVersion) enCurso = null;
    });
  return enCurso;
}

// Se llama al crear, editar o borrar un cliente para que la próxima pantalla
// vea los datos frescos en vez de la copia en caché.
export function invalidarClientesLigeros() {
  cache = null;
  enCurso = null;
  version += 1;
}
