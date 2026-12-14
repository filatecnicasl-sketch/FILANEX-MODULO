import { resumen, secciones } from "./detalleFacturaLuzDatos.js";

const formato = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 12 });

function Campo({ valor, unidad, etiqueta, cambiar }) {
  if (!cambiar) return valor == null ? "—" : typeof valor === "number" ? `${formato.format(valor)}${unidad ? ` ${unidad}` : ""}` : valor;
  return <input aria-label={etiqueta} type={unidad === "fecha" ? "date" : "text"}
    inputMode={unidad === "fecha" || unidad === "texto" ? undefined : "decimal"}
    value={valor ?? ""} onChange={(evento) => cambiar(evento.target.value)} className="input min-w-20" />;
}

export default function DetalleFacturaLuz({ detalle = {}, onChange }) {
  return (
    <section className="rounded-xl border border-white/10 p-3 text-sm text-slate-300 space-y-3">
      <h3 className="font-semibold">Desglose de la factura eléctrica</h3>
      <p className="text-xs text-slate-400">Corresponde al periodo de esta factura, no a todo el año. Si un dato no aparece, déjalo en blanco.</p>
      <dl className="grid gap-2 sm:grid-cols-2">
        {resumen.map(([campo, etiqueta, unidad]) => (onChange || detalle[campo] != null) && (
          <div key={campo}>
            <dt className="text-slate-400">{etiqueta}{onChange && !["fecha", "días"].includes(unidad) ? ` (${unidad})` : ""}</dt>
            <dd><Campo valor={detalle[campo]} unidad={unidad} etiqueta={etiqueta} cambiar={onChange && ((valor) => onChange({
              ...detalle, [campo]: valor, ...(campo === "diasPeriodo" ? { diasPeriodoEstimados: false } : {}),
            }))} />{campo === "diasPeriodo" && detalle.diasPeriodoEstimados && <small> Estimados a partir de las fechas</small>}</dd>
          </div>
        ))}
      </dl>
      {secciones.map(([seccion, titulo, columnas]) => {
        const lineas = detalle[seccion] ?? [];
        if (!lineas.length && !onChange) return null;
        return <div key={seccion} className="space-y-1">
          <h4 className="font-semibold">{titulo}</h4>
          {lineas.length > 0 && <div className="overflow-x-auto"><table className="w-full text-left">
            <thead><tr>{columnas.map(([campo, etiqueta]) => <th key={campo} scope="col" className="p-1 whitespace-nowrap">{etiqueta}</th>)}{onChange && <th scope="col"><span className="sr-only">Acciones</span></th>}</tr></thead>
            <tbody>{lineas.map((linea, indice) => <tr key={indice}>
              {columnas.map(([campo, etiqueta, unidad]) => <td key={campo} className="p-1 whitespace-nowrap">
                <Campo valor={linea[campo]} unidad={unidad} etiqueta={`${titulo}, línea ${indice + 1}: ${etiqueta}`} cambiar={onChange && ((valor) => onChange({
                  ...detalle, [seccion]: lineas.map((fila, posicion) => posicion === indice ? { ...fila, [campo]: valor } : fila),
                }))} />
              </td>)}
              {onChange && <td><button type="button" className="btn-ghost" aria-label={`Quitar línea ${indice + 1} de ${titulo}`} onClick={() => onChange({ ...detalle, [seccion]: lineas.filter((_, posicion) => posicion !== indice) })}>Quitar</button></td>}
            </tr>)}</tbody>
          </table></div>}
          {onChange && lineas.length < 120 && <button type="button" className="btn-ghost" onClick={() => onChange({ ...detalle, [seccion]: [...lineas, {}] })}>Añadir línea · {titulo}</button>}
        </div>;
      })}
    </section>
  );
}
