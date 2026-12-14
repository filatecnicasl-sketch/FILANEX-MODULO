import { useEffect, useState } from "react";
import { esAdmin, esSuperAdmin } from "../../lib/sesion.js";

const campos = {
  nombre: ["Nombre completo", 160],
  documento: ["DNI / NIE u otro documento", 40],
  domicilio: ["Domicilio", 300],
  telefono: ["Teléfono(s)", 80],
};

function valoresRegistro(registro) {
  return Object.fromEntries(Object.keys(campos).map((campo) => [campo, registro?.[campo] ?? ""]));
}

export default function RegistroRecepcion({ ordenId, editable = false }) {
  const [abierto, setAbierto] = useState(false);
  if (!esAdmin() && !esSuperAdmin()) return null;
  return (
    <section className="rounded-lg border border-slate-400/40 p-3 text-sm">
      <button type="button" className="font-semibold underline" aria-expanded={abierto} onClick={() => setAbierto(!abierto)}>
        Registro privado de quien entrega el vehículo
      </button>
      {abierto && <DetalleRegistro key={ordenId} ordenId={ordenId} editable={editable} />}
    </section>
  );
}

function DetalleRegistro({ ordenId, editable }) {
  const ruta = `/api/taller/ordenes/${ordenId}/registro-recepcion`;
  const [datos, setDatos] = useState(null);
  const [valores, setValores] = useState(() => valoresRegistro());
  const [guardando, setGuardando] = useState(false);
  const [mensaje, setMensaje] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const control = new AbortController();
    async function consultar() {
      try {
        const respuesta = await fetch(ruta, { cache: "no-store", signal: control.signal });
        if (!respuesta.ok) throw new Error("No se pudo consultar el registro de recepción.");
        const resultado = await respuesta.json();
        setDatos(resultado);
        setValores(valoresRegistro(resultado.registro));
      } catch (fallo) {
        if (!control.signal.aborted) setError(fallo.message);
      }
    }
    consultar();
    return () => control.abort();
  }, [ruta]);

  async function guardar(evento) {
    evento.preventDefault();
    setGuardando(true);
    setMensaje("");
    setError("");
    try {
      const respuesta = await fetch(ruta, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...valores, revision: datos.registro?.revision ?? null }),
      });
      const resultado = await respuesta.json().catch(() => null);
      if (!respuesta.ok) throw new Error(resultado?.error || "No se pudo guardar el registro de recepción.");
      setDatos({ ...datos, registro: resultado.registro });
      setValores(valoresRegistro(resultado.registro));
      setMensaje("Registro guardado.");
    } catch (fallo) {
      setError(fallo.message);
    } finally {
      setGuardando(false);
    }
  }

  const modificado = Object.keys(campos).some((campo) => valores[campo].trim() !== (datos?.registro?.[campo] ?? ""));
  return (
    <div className="mt-3 space-y-3">
      {error && <p role="alert">{error}</p>}
      {mensaje && <p role="status">{mensaje}</p>}
      {!datos && !error && <p>Cargando registro…</p>}
      {datos && (editable ? (
        <form onSubmit={guardar} className="space-y-2" autoComplete="off">
          {!datos.registro && datos.nombreAnotado && <p>Nombre anotado en recepción: {datos.nombreAnotado}. Confírmalo antes de registrarlo.</p>}
          <p>Estos datos no cambian la ficha del titular ni salen en la hoja de trabajos. Anota solo lo necesario.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {Object.entries(campos).map(([campo, [etiqueta, maximo]]) => (
              <label key={campo}>{etiqueta}
                <input className="input w-full" value={valores[campo]} maxLength={maximo} disabled={guardando}
                  onChange={(evento) => setValores((actuales) => ({ ...actuales, [campo]: evento.target.value }))} />
              </label>
            ))}
          </div>
          <button type="submit" className="btn-primary" disabled={guardando || !modificado}>Guardar registro de recepción</button>
        </form>
      ) : datos.registro?.nombre ? (
        <dl className="grid gap-2 sm:grid-cols-2">
          {Object.entries(campos).map(([campo, [etiqueta]]) => (
            <div key={campo}><dt className="font-semibold">{etiqueta}</dt><dd>{datos.registro[campo] || "No consta"}</dd></div>
          ))}
        </dl>
      ) : <p>No hay datos registrados.</p>)}
      {!!datos?.registro?.cambios?.length && (
        <details>
          <summary>Historial de cambios</summary>
          <ul className="mt-2 space-y-1">
            {[...datos.registro.cambios].reverse().map((cambio, indice) => (
              <li key={`${cambio.fecha}-${indice}`}>
                {new Date(cambio.fecha).toLocaleString("es-ES")} · {cambio.usuario || cambio.cuenta} · {cambio.campos.map((campo) => campos[campo]?.[0] ?? campo).join(", ")}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
