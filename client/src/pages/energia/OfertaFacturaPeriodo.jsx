const periodos = ["P1", "P2", "P3", "P4", "P5", "P6"];
const importes = [["reactiva", "Reactiva (€)"], ["excesos", "Excesos (€)"], ["alquiler", "Alquiler (€)"], ["otros", "Otros cargos o descuentos (€)"], ["impuesto", "Impuesto eléctrico (%)"], ["iva", "IVA (%)"]];
const euros = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" });

export default function OfertaFacturaPeriodo({ factura, oferta, onChange, onCalcular, comparativa, calculando }) {
  const campo = (nombre, valor, cambiar, negativo = false) => <input className="input num" aria-label={nombre}
    type="number" step="any" min={negativo ? undefined : 0} value={valor ?? ""}
    onChange={(evento) => cambiar(evento.target.value === "" ? undefined : evento.target.valueAsNumber)} />;
  const resultado = comparativa?.resultado;
  return <section className="rounded-xl border border-slate-500/40 p-4 space-y-3">
    <h3 className="font-semibold">Oferta para el mismo periodo facturado</h3>
    <div className="grid gap-2 sm:grid-cols-2">
      {[["potencia", "Potencia", "€/kW·día"], ["energia", "Energía", "€/kWh"]].map(([tipo, etiqueta, unidad]) => {
        const tramos = tipo === "potencia" ? periodos : periodos.filter((periodo) => factura?.energia?.some((linea) => linea.tramo?.toUpperCase().match(/^P[1-6](?!\w)/)?.[0] === periodo));
        return <div key={tipo}>
          <p className="text-sm font-semibold">{etiqueta} ({unidad})</p>
          <div className="grid grid-cols-2 gap-2">
            {tramos.map((periodo) => <label key={periodo} className="text-sm">{periodo}{campo(`${etiqueta} ${periodo}`, oferta[tipo]?.[periodo], (valor) => onChange({ ...oferta, [tipo]: { ...oferta[tipo], [periodo]: valor } }))}</label>)}
          </div>
        </div>;
      })}
    </div>
    <label className="block text-sm">Red eléctrica
      <select aria-label="Red eléctrica" className="input" value={oferta.redModo ?? ""} onChange={(evento) => onChange({ ...oferta, redModo: evento.target.value })}>
        <option value="">Indica cómo se factura</option><option value="incluida">Incluida en los precios</option><option value="separada">Se cobra por separado</option>
      </select>
    </label>
    {oferta.redModo === "separada" && <label className="block text-sm">Importe de red para el periodo (€){campo("Importe de red para el periodo", oferta.red, (valor) => onChange({ ...oferta, red: valor }))}</label>}
    <p className="text-xs">Indica los importes aplicables a esos mismos días. Pon 0 solo si el concepto no se cobra. Este cálculo admite una base eléctrica común (sin alquiler) y un único tipo de IVA.</p>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {importes.map(([clave, etiqueta]) => <label key={clave} className="text-sm">{etiqueta}{campo(etiqueta, oferta[clave], (valor) => onChange({ ...oferta, [clave]: valor }), clave === "otros")}</label>)}
    </div>
    <button type="button" className="btn-primary" onClick={onCalcular} disabled={calculando}>{calculando ? "Calculando…" : "Calcular comparativa"}</button>
    {comparativa?.faltan?.length > 0 && <ul className="list-disc pl-5 text-sm text-amber-600">{comparativa.faltan.map((aviso) => <li key={aviso}>{aviso}</li>)}</ul>}
    {resultado && <div className="space-y-2" aria-live="polite">
      <p>Factura: <b>{euros.format(resultado.actual)}</b> · Oferta simulada: <b>{euros.format(resultado.total)}</b></p>
      <p className="font-bold">{resultado.diferencia < 0 ? "Sobrecoste" : "Ahorro"} del periodo: {euros.format(Math.abs(resultado.diferencia))} ({Math.abs(resultado.porcentaje)} %)</p>
      <details><summary>Ver cálculo de la oferta</summary>
        <dl className="grid grid-cols-2 gap-1 text-sm">
          {[["potencia", "Potencia"], ["energia", "Energía"], ["red", "Red separada"], ["baseImpuesto", "Base eléctrica"], ["impuesto", "Impuesto eléctrico"], ["baseIva", "Base IVA"], ["iva", "IVA"]].map(([clave, etiqueta]) => <div key={clave}><dt>{etiqueta}</dt><dd>{euros.format(resultado[clave])}</dd></div>)}
          {importes.slice(0,4).map(([clave, etiqueta]) => <div key={clave}><dt>{etiqueta}</dt><dd>{euros.format(oferta[clave])}</dd></div>)}
        </dl>
        {Object.entries(resultado.lineas).map(([tipo, lineas]) => <ul key={tipo} className="text-sm mt-2"><li className="font-semibold">{tipo === "potencia" ? "Potencia por periodo" : "Energía por periodo"}</li>{lineas.map((linea, indice) => <li key={indice}>{linea.tramo}: {linea.cantidad} {tipo === "potencia" ? `kW × ${linea.dias} días` : "kWh"} × {linea.precio} = {euros.format(linea.importe)}</li>)}</ul>)}
      </details>
    </div>}
  </section>;
}
