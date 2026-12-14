import { useState } from "react";

export default function ConflictoCliente({ conflicto, onElegir, onConfirmar, guardando }) {
  const [motivo, setMotivo] = useState("");
  if (!conflicto) return null;
  return (
    <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2 text-sm text-slate-800">
      <p className="font-semibold">Revisa las fichas antes de continuar</p>
      <p>{conflicto.error}</p>
      {(conflicto.candidatos ?? []).map(ficha => (
        <div key={ficha._id} className="rounded border border-amber-200 bg-white p-2">
          <p>Ficha {ficha.codigo || "sin código"} · {ficha.nombre}{ficha.archivado ? " · Archivada" : ""}</p>
          <p className="text-xs">{[ficha.nif, ficha.telefono].filter(Boolean).join(" · ") || "Sin identificación de contacto"}</p>
          {onElegir && !ficha.archivado && <button type="button" className="btn-ghost mt-1 text-xs" disabled={guardando} onClick={() => onElegir(ficha)}>Seleccionar esta ficha sin crear otra</button>}
        </div>
      ))}
      {conflicto.codigo === "CONFLICTO_NOMBRE" && onConfirmar && (
        <>
          <label className="block text-xs">Solo si has contrastado que es otra persona con NIF o teléfonos diferenciados, explica el motivo:
            <textarea className="input mt-1 w-full" value={motivo} onChange={evento => setMotivo(evento.target.value)} minLength={10} maxLength={2000} placeholder="Dato contrastado que distingue ambas identidades" />
          </label>
          <button type="button" className="btn-ghost text-xs" disabled={guardando || motivo.trim().length < 10} onClick={() => onConfirmar(motivo.trim())}>Confirmo que es otra persona y guardar con justificación</button>
        </>
      )}
      <p className="text-xs">No se ha unido ni eliminado ninguna ficha. Los datos y archivos del formulario siguen aquí.</p>
    </div>
  );
}
