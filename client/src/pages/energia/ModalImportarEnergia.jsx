import { useRef, useState } from "react";
import DetalleFacturaLuz from "./DetalleFacturaLuz.jsx";
import { prepararDetalleFactura } from "./detalleFacturaLuzDatos.js";
import { euros } from "../../components/ui.jsx";
import SelectorContacto from "../../components/SelectorContacto.jsx";
import { fondoSeguro } from "../../lib/cierreProtegido.js";

// Importar una factura de luz o gas con IA para dar de alta el suministro.
// Flujo: subir PDF/foto → la IA lee CUPS, titular, comercializadora, tarifa,
// potencia y consumo → el usuario revisa (todo editable) → se crea el
// suministro (y el cliente/comercializadora si hacen falta).
//
// Igual que el OCR de compras: nada se crea sin confirmación del usuario.
export default function ModalImportarEnergia({ clientes, comercializadoras, onGuardado, onCerrar }) {
  const [paso, setPaso] = useState("subir"); // subir | leyendo | revisar
  const [error, setError] = useState(null);
  const [detalleFactura, setDetalleFactura] = useState({});
  const [resultado, setResultado] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  // Campos editables tras la lectura.
  const [cups, setCups] = useState("");
  const [tipo, setTipo] = useState("luz");
  const [clienteId, setClienteId] = useState("");
  const [crearTitular, setCrearTitular] = useState(false);
  const [titular, setTitular] = useState({});
  const [comercializadoraId, setComercializadoraId] = useState("");
  const [comercializadora, setComercializadora] = useState({});
  const [calle, setCalle] = useState("");
  const [cp, setCp] = useState("");
  const [ciudad, setCiudad] = useState("");
  const [tarifa, setTarifa] = useState("");
  const [potenciaPunta, setPotenciaPunta] = useState("");
  const [potenciaValle, setPotenciaValle] = useState("");
  const [potencias, setPotencias] = useState([]);
  const [consumoAnual, setConsumoAnual] = useState("");
  // Cuando la factura leída es de un CUPS ya dado de alta: renovar (actualizar
  // el suministro existente) o crear uno nuevo si el CUPS leído es otro.
  const [modoExiste, setModoExiste] = useState("actualizar");
  const [fechaAlta, setFechaAlta] = useState("");
  const inputRef = useRef(null);

  async function leer(fichero) {
    setPaso("leyendo");
    setError(null);
    try {
      const fd = new FormData();
      fd.append("documento", fichero);
      const r = await fetch("/api/energia/suministros/ocr", { method: "POST", body: fd });
      const datos = await r.json();
      if (!r.ok) throw new Error(datos.error || "No se pudo leer la factura");

      const e = datos.extraccion;
      setCups(e.cups ?? "");
      setTipo(e.tipo ?? "luz");
      const vinculado = datos.suministroExistente?.clienteId;
      const sugerido = datos.clienteSugerido?._id;
      setClienteId(vinculado ?? sugerido ?? "");
      setTitular(e.titular ?? {});
      setCrearTitular(!vinculado && !sugerido && !datos.coincidenciaConflictiva && Boolean(datos.nifTitularValido && e.titular?.nombre));
      setComercializadora(e.comercializadora ?? {});
      setComercializadoraId(!datos.comercializadoraConflictiva && e.comercializadora?.nombre ? "__nueva__" : "");
      setCalle(e.direccionSuministro?.calle ?? "");
      setCp(e.direccionSuministro?.cp ?? "");
      setCiudad(e.direccionSuministro?.ciudad ?? "");
      setTarifa(e.tarifa || datos.suministroExistente?.tarifa || "");
      setPotenciaPunta(e.potenciaPunta ?? "");
      setPotenciaValle(e.potenciaValle ?? "");
      setPotencias(Array.from({ length: 6 }, (_, indice) => e.potencias?.[indice] ?? ""));
      setConsumoAnual(e.consumoAnual ?? "");
      setModoExiste("actualizar");
      setFechaAlta("");
      setDetalleFactura(e.facturaDetalle ?? {});
      setResultado(datos);
      setPaso("revisar");
    } catch (err) {
      setError(err.message);
      setPaso("subir");
    }
  }

  async function confirmar(ev) {
    ev.preventDefault();
    setOcupado(true);
    setError(null);
    try {
      const actualizar = yaExiste && modoExiste === "actualizar";
      const existente = actualizar ? resultado.suministroExistente : null;
      const detalle = tipo === "luz" ? prepararDetalleFactura(detalleFactura) : {};
      if (existente && cups !== existente.cups) throw new Error("Para guardar esta factura con otro CUPS, selecciona «Es otro suministro».");
      if (existente?.periodoHastaFactura && Object.keys(detalle).some((campo) => !["periodoDesde", "periodoHasta", "diasPeriodo", "diasPeriodoEstimados"].includes(campo)) &&
          (!detalle.periodoHasta || detalle.periodoHasta < existente.periodoHastaFactura)) {
        throw new Error("Indica una fecha final igual o posterior a la de la factura guardada para sustituir su desglose.");
      }
      const altaComercializadora = comercializadoraId === "__nueva__" ? comercializadora : undefined;
      const cuerpo = {
        altaTitular: puedeCrearTitular && crearTitular ? titular : undefined,
        altaComercializadora,
        cups,
        tipo,
        cliente: clienteId || null,
        comercializadora: altaComercializadora ? undefined : (comercializadoraId || (existente ? undefined : null)),
        direccion: { calle, cp, ciudad },
        tarifa,
        consumoAnual: consumoAnual === "" ? undefined : consumoAnual,
        facturaDetalle: Object.keys(detalle).length ? detalle : undefined,
      };
      const mismaTarifa = existente?.tarifa?.trim().toUpperCase() === tarifa.trim().toUpperCase();
      const leerKw = (valor) => {
        const kw = Number(String(valor).trim().replace(",", "."));
        return Number.isFinite(kw) && kw > 0 ? kw : undefined;
      };
      if (tipo === "luz" && seisPeriodos) {
        const valores = potencias.map(leerKw);
        if (valores.some((kw) => kw !== undefined)) {
          cuerpo.potencias = valores.map((kw, indice) => kw ?? (mismaTarifa ? existente?.potencias?.[indice] : null) ?? null);
        }
      } else if (tipo === "luz") {
        cuerpo.potenciaPunta = leerKw(potenciaPunta);
        cuerpo.potenciaValle = leerKw(potenciaValle);
      }

      // 2. Renovación: la factura es de un CUPS ya dado de alta y el usuario
      //    elige actualizarlo (misma compañía u otra nueva) en vez de crear
      //    un duplicado. La fecha de alta solo se toca si la pone el usuario.
      if (yaExiste && modoExiste === "actualizar") {
        if (fechaAlta) cuerpo.fechaAlta = fechaAlta;
        const r = await fetch(`/api/energia/suministros/${resultado.suministroExistente._id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(cuerpo),
        });
        const datos = await r.json();
        if (!r.ok) throw new Error(datos.error || "No se pudo actualizar el suministro");
        onGuardado?.(datos);
        return;
      }

      // 3. Suministro nuevo.
      const r = await fetch("/api/energia/suministros", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cuerpo),
      });
      const datos = await r.json();
      if (!r.ok) throw new Error(datos.error || "No se pudo crear el suministro");

      onGuardado?.(datos);
    } catch (err) {
      setError(err.message);
    } finally {
      setOcupado(false);
    }
  }

  const e = resultado?.extraccion;
  const yaExiste = Boolean(resultado?.suministroExistente);
  const puedeCrearTitular = !clienteId && !(modoExiste === "actualizar" && resultado?.suministroExistente?.clienteId);
  const seisPeriodos = /^(3\.|6\.)/.test(tarifa.trim()) || (!tarifa.trim() && potencias.some((kw) => kw !== ""));
  const nombreComNueva = comercializadora.nombre ?? "";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" {...fondoSeguro(onCerrar)}>
      <div
        className="panel max-w-3xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4"
        onClick={(ev) => ev.stopPropagation()}
      >
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-lg font-bold text-white">Importar factura de luz o gas</h2>
            <p className="text-sm text-slate-500">
              La IA lee el CUPS, el titular, la comercializadora, la tarifa y el consumo; tú revisas y confirmas.
            </p>
          </div>
          <button onClick={onCerrar} className="btn-ghost !px-3 !py-1.5 text-sm">Cerrar</button>
        </div>

        {paso === "subir" && (
          <div className="space-y-4">
            <label
              className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-600/60 px-6 py-12 cursor-pointer hover:border-sky-500/60 hover:bg-sky-500/5 transition-colors"
              onDragOver={(ev) => ev.preventDefault()}
              onDrop={(ev) => {
                ev.preventDefault();
                const f = ev.dataTransfer.files?.[0];
                if (f) leer(f);
              }}
            >
              <input
                ref={inputRef}
                type="file"
                accept="application/pdf,image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(ev) => {
                  const f = ev.target.files?.[0];
                  if (f) leer(f);
                }}
              />
              <span className="text-4xl">⚡</span>
              <span className="text-slate-300 font-medium">
                Arrastra aquí la factura o pulsa para elegirla
              </span>
              <span className="text-xs text-slate-500">PDF, foto o captura · luz o gas</span>
            </label>
            {error && <p className="text-sm text-rose-400">{error}</p>}
          </div>
        )}

        {paso === "leyendo" && (
          <div className="flex flex-col items-center gap-3 py-14">
            <div className="h-8 w-8 rounded-full border-2 border-sky-500 border-t-transparent animate-spin" />
            <p className="text-slate-300">Leyendo la factura con la IA…</p>
            <p className="text-xs text-slate-500">Suele tardar unos segundos</p>
          </div>
        )}

        {paso === "revisar" && e && (
          <form onSubmit={confirmar} className="space-y-4">
            {(resultado.avisos ?? []).length > 0 && (
              <ul className="rounded-xl border border-amber-400/30 bg-amber-400/5 px-4 py-3 text-sm text-amber-300 space-y-1">
                {resultado.avisos.map((a, i) => (
                  <li key={i}>⚠ {a}</li>
                ))}
              </ul>
            )}

            <div className="grid sm:grid-cols-3 gap-3">
              <label className="text-sm text-slate-400 sm:col-span-2">
                CUPS *
                <input
                  value={cups}
                  onChange={(ev) => setCups(ev.target.value.toUpperCase().replace(/[\s-]/g, ""))}
                  className="input num"
                  required
                />
              </label>
              <label className="text-sm text-slate-400">
                Tipo *
                <select value={tipo} onChange={(ev) => setTipo(ev.target.value)} className="input">
                  <option value="luz">Luz</option>
                  <option value="gas">Gas</option>
                </select>
              </label>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div className="text-sm text-slate-400">
                Cliente (titular de la factura)
                {resultado.clienteSugerido && (
                  <p className="text-xs text-emerald-400 mb-1">
                    Detectado: {resultado.clienteSugerido.nombre}
                    {resultado.clienteSugerido.grupo ? ` · grupo ${resultado.clienteSugerido.grupo}` : ""}
                  </p>
                )}
                <SelectorContacto tipo="cliente" contactos={clientes} valor={clienteId} onChange={(id) => {
                  setClienteId(id);
                  if (id) setCrearTitular(false);
                }} />
                {modoExiste === "actualizar" && resultado.suministroExistente?.clienteId && resultado.clienteSugerido?._id !== resultado.suministroExistente.clienteId && (
                  <p className="text-xs text-amber-400 mt-1">El suministro ya tiene cliente. Revisa la titularidad: el OCR no cambia ese vínculo automáticamente.</p>
                )}
                {puedeCrearTitular && (
                  <label className="flex gap-2 items-center mt-2">
                    <input type="checkbox" checked={crearTitular} onChange={(ev) => setCrearTitular(ev.target.checked)} />
                    Dar de alta y vincular al titular al guardar
                  </label>
                )}
                {!clienteId && !crearTitular && e.titular?.nombre && <p className="text-xs mt-1">Titular leído: {e.titular.nombre}{e.titular.nif ? " · " + e.titular.nif : ""}.</p>}
                {puedeCrearTitular && crearTitular && (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    {[["nombre", "Nombre del titular"], ["nif", "NIF/CIF del titular"], ["calle", "Dirección del titular"], ["cp", "Código postal del titular"], ["ciudad", "Localidad del titular"], ["provincia", "Provincia del titular"]].map(([campo, etiqueta]) => (
                      <label key={campo} className="text-xs">{etiqueta}
                        <input className="input" value={titular[campo] ?? ""} required={["nombre", "nif"].includes(campo)}
                          onChange={(ev) => setTitular({ ...titular, [campo]: ev.target.value })} />
                      </label>
                    ))}
                  </div>
                )}
              </div>
              <div className="text-sm text-slate-400">
                <label>
                  Comercializadora (la que emite la factura)
                  <select value={comercializadoraId} onChange={(ev) => setComercializadoraId(ev.target.value)} className="input">
                    <option value="">{yaExiste && modoExiste === "actualizar" ? "Conservar la actual" : "— Sin asignar —"}</option>
                    {resultado.comercializadoraSugerida && !comercializadoras.some((item) => item._id === resultado.comercializadoraSugerida._id) && (
                      <option value={resultado.comercializadoraSugerida._id}>{resultado.comercializadoraSugerida.nombre}</option>
                    )}
                    {comercializadoras.map((item) => <option key={item._id} value={item._id}>{item.nombre}</option>)}
                    <option value="__nueva__">{resultado.comercializadoraSugerida ? "Vincular la ficha detectada y completar sus datos vacíos" : "Dar de alta y vincular al guardar"}</option>
                  </select>
                </label>
                {comercializadoraId !== "__nueva__" && nombreComNueva && <p className="text-xs mt-1">Emisora leída: {nombreComNueva}</p>}
                {comercializadoraId === "__nueva__" && (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    {[["nombre", "Nombre de la comercializadora"], ["nif", "NIF/CIF de la comercializadora"], ["calle", "Dirección de la comercializadora"], ["cp", "Código postal"], ["ciudad", "Localidad"], ["telefono", "Teléfono"], ["email", "Correo electrónico"]].map(([campo, etiqueta]) => (
                      <label key={campo} className="text-xs">{etiqueta}
                        <input className="input" value={comercializadora[campo] ?? ""} required={campo === "nombre"}
                          onChange={(ev) => setComercializadora({ ...comercializadora, [campo]: ev.target.value })} />
                      </label>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="grid sm:grid-cols-3 gap-3">
              <label className="text-sm text-slate-400 sm:col-span-2">
                Dirección del suministro
                <input value={calle} onChange={(ev) => setCalle(ev.target.value)} className="input" />
              </label>
              <label className="text-sm text-slate-400">
                Código postal
                <input value={cp} onChange={(ev) => setCp(ev.target.value)} className="input" />
              </label>
              <label className="text-sm text-slate-400">
                Ciudad
                <input value={ciudad} onChange={(ev) => setCiudad(ev.target.value)} className="input" />
              </label>
              <label className="text-sm text-slate-400">
                Tarifa / peaje
                <input value={tarifa} onChange={(ev) => setTarifa(ev.target.value)} className="input" />
              </label>
              {tipo === "luz" ? (
                <>
                  {seisPeriodos ? (
                    <div className="sm:col-span-3 space-y-2">
                      <p className="text-sm text-slate-400">Potencia contratada por periodo (kW)</p>
                      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                        {potencias.map((kw, indice) => (
                          <label key={indice} className="text-sm text-slate-400">
                            P{indice + 1}
                            <input
                              value={kw}
                              onChange={(ev) => setPotencias((valores) => valores.map((valor, posicion) => posicion === indice ? ev.target.value : valor))}
                              className="input num"
                              inputMode="decimal"
                              placeholder="Sin lectura"
                            />
                          </label>
                        ))}
                      </div>
                      {yaExiste && modoExiste === "actualizar" && (
                        <p className="text-xs text-slate-400">Si no cambia la tarifa, los periodos en blanco conservan la potencia guardada.</p>
                      )}
                    </div>
                  ) : (
                    <>
                      <label className="text-sm text-slate-400">
                        Potencia punta · P1 (kW)
                        <input value={potenciaPunta} onChange={(ev) => setPotenciaPunta(ev.target.value)} className="input num" inputMode="decimal" placeholder="Sin lectura" />
                      </label>
                      <label className="text-sm text-slate-400">
                        Potencia valle · P2 (kW)
                        <input value={potenciaValle} onChange={(ev) => setPotenciaValle(ev.target.value)} className="input num" inputMode="decimal" placeholder="Sin lectura" />
                      </label>
                    </>
                  )}
                  <label className="text-sm text-slate-400 sm:col-span-2">
                    Consumo anual (kWh)
                    <input
                      value={consumoAnual}
                      onChange={(ev) => setConsumoAnual(ev.target.value)}
                      className="input num"
                      inputMode="decimal"
                    />
                  </label>
                </>
              ) : (
                <label className="text-sm text-slate-400 sm:col-span-2">
                  Consumo anual (kWh)
                  <input
                    value={consumoAnual}
                    onChange={(ev) => setConsumoAnual(ev.target.value)}
                    className="input num"
                    inputMode="decimal"
                  />
                </label>
              )}
            </div>

            {tipo === "luz" ? (
              <>
                <DetalleFacturaLuz detalle={detalleFactura} onChange={setDetalleFactura} />
                {e.avisosFacturaDetalle?.length > 0 && (
                  <div className="text-sm text-amber-300">
                    <p>Avisos de la lectura inicial. Contrasta los importes con el original:</p>
                    <ul className="list-disc pl-5">{e.avisosFacturaDetalle.map((aviso) => <li key={aviso}>{aviso}</li>)}</ul>
                  </div>
                )}
                <p className="text-xs text-slate-400">
                  Al confirmar se guarda el desglose revisado en la ficha.
                  {yaExiste && modoExiste === "actualizar" && resultado.suministroExistente.tieneFacturaDetalle && " Esta factura sustituirá el desglose anterior si guardas datos nuevos."}
                </p>
              </>
            ) : <section className="rounded-xl border border-white/10 px-4 py-3 text-sm text-slate-300 space-y-2">
              <h3 className="font-semibold">Datos de la factura leída</h3>
              <dl className="grid gap-2 sm:grid-cols-2">
                <div>
                  <dt className="text-slate-400">Días facturados</dt>
                  <dd>{e.diasPeriodo ?? "No leído"}{e.diasPeriodoEstimados && " (estimados a partir de las fechas)"}</dd>
                </div>
                <div>
                  <dt className="text-slate-400">Término de energía (sin impuestos)</dt>
                  <dd>{e.importeTerminoEnergia != null ? euros(e.importeTerminoEnergia) : "No leído"}</dd>
                </div>
                <div>
                  <dt className="text-slate-400">Consumo del periodo</dt>
                  <dd>{e.consumoPeriodo != null ? `${Number(e.consumoPeriodo).toLocaleString("es-ES")} kWh` : "No leído"}</dd>
                </div>
                <div>
                  <dt className="text-slate-400">Total de la factura</dt>
                  <dd>{e.importeTotal != null ? euros(e.importeTotal) : "No leído"}</dd>
                </div>
              </dl>
              <div>
                <p className="text-slate-400">Precio de energía (€/kWh)</p>
                {e.preciosEnergia?.length ? (
                  <ul>
                    {e.preciosEnergia.map(({ tramo, precio }, indice) => (
                      <li key={indice}>{tramo}: {precio.toLocaleString("es-ES", { maximumFractionDigits: 10 })} €/kWh</li>
                    ))}
                  </ul>
                ) : <p>No leído</p>}
              </div>
              <p className="text-xs text-slate-400">Comprueba estos datos con la factura. Este resumen no se guarda en la ficha del suministro.</p>
            </section>}

            {yaExiste && (
              <div className="rounded-xl border border-sky-400/30 bg-sky-400/5 px-4 py-3 space-y-2">
                <p className="text-sm text-sky-200">
                  El CUPS <b className="num">{resultado.suministroExistente.cups}</b> ya está dado de
                  alta{resultado.suministroExistente.cliente ? ` (${resultado.suministroExistente.cliente})` : ""}.
                  ¿Qué quieres hacer con los datos de esta factura?
                </p>
                <label className="flex items-start gap-2 text-sm text-slate-300 cursor-pointer">
                  <input
                    type="radio"
                    className="mt-1"
                    checked={modoExiste === "actualizar"}
                    onChange={() => setModoExiste("actualizar")}
                  />
                  <span>
                    <b>Renovar o cambiar de compañía:</b> actualizar el suministro existente con la
                    comercializadora, tarifa, potencias y consumo de esta factura.
                  </span>
                </label>
                <label className="flex items-start gap-2 text-sm text-slate-300 cursor-pointer">
                  <input
                    type="radio"
                    className="mt-1"
                    checked={modoExiste === "nuevo"}
                    onChange={() => setModoExiste("nuevo")}
                  />
                  <span>
                    <b>Es otro suministro:</b> crear uno nuevo (corrige antes el CUPS leído, que
                    debe ser distinto).
                  </span>
                </label>
                {modoExiste === "actualizar" && (
                  <label className="block text-sm text-slate-400 pt-1">
                    Fecha de alta en la comercializadora (opcional, para los avisos de renovación)
                    <input
                      type="date"
                      value={fechaAlta}
                      onChange={(ev) => setFechaAlta(ev.target.value)}
                      className="input"
                    />
                  </label>
                )}
                {modoExiste === "nuevo" && cups === resultado.suministroExistente.cups && (
                  <p className="text-xs text-amber-300">
                    Edita el CUPS: no pueden darse de alta dos suministros con el mismo número.
                  </p>
                )}
              </div>
            )}

            {error && <p className="text-sm text-rose-400">{error}</p>}

            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setPaso("subir")} className="btn-ghost">
                Otra factura
              </button>
              <button
                type="submit"
                disabled={
                  ocupado ||
                  !cups ||
                  (yaExiste && modoExiste === "nuevo" && cups === resultado.suministroExistente.cups)
                }
                className="btn-primary"
              >
                {ocupado
                  ? "Guardando…"
                  : yaExiste && modoExiste === "actualizar"
                    ? "Actualizar suministro"
                    : "Crear suministro"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
