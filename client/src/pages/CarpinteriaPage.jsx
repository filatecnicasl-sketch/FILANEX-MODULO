import { useCallback, useEffect, useState } from "react";
import CabeceraPagina from "../components/CabeceraPagina.jsx";
import BuscadorEntidad from "../components/BuscadorEntidad.jsx";
import DocumentosCarpinteria from "../components/DocumentosCarpinteria.jsx";
import { imprimirCarpinteria } from "../utils/imprimir-carpinteria.js";

const estados = {
  pendiente_presupuesto: "Pendiente de presupuesto",
  aceptado: "Aceptado",
  fabricacion: "En fabricación",
  pendiente_montaje: "Pendiente de montaje",
  terminado: "Terminado",
};
const vacio = () => ({ cliente: "", titulo: "", descripcion: "", direccionMontaje: "", fechaPrevista: "", fechaMontaje: "", estado: "pendiente_presupuesto", medidas: [], materiales: [], costes: [], notasFabricacion: "", notasMontaje: "", costesRealesCompletos: false });
const fechaInput = (fecha) => fecha ? String(fecha).slice(0, 10) : "";
const formatoFecha = new Intl.DateTimeFormat("es-ES", { dateStyle: "medium", timeZone: "UTC" });
const importe = (valor) => new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(valor);
const campo = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";

async function peticion(url, opciones) {
  let respuesta;
  try { respuesta = await fetch(url, opciones); }
  catch {
    if (opciones?.method === "POST") throw new Error("Se perdió la conexión y no se puede confirmar la operación. Antes de repetirla, comprueba si ya se guardó.");
    throw new Error("No se pudo conectar. Conserva la ficha abierta y comprueba la conexión antes de reintentar.");
  }
  const datos = await respuesta.json();
  if (!respuesta.ok) throw new Error(datos.error || "No se ha podido completar la operación.");
  return datos;
}

function Texto({ titulo, value, onChange, ...props }) {
  return <label className="block text-sm font-medium text-slate-700">{titulo}<input className={`${campo} mt-1`} value={value ?? ""} onChange={onChange} {...props} /></label>;
}

function Area({ titulo, value, onChange }) {
  return <label className="block text-sm font-medium text-slate-700">{titulo}<textarea className={`${campo} mt-1`} rows={3} value={value ?? ""} onChange={onChange} /></label>;
}

function BuscarArticulo({ valor, onElegir }) {
  const [texto, setTexto] = useState("");
  const [resultados, setResultados] = useState([]);
  const [error, setError] = useState("");
  useEffect(() => {
    const consulta = texto.trim();
    if (consulta.length < 2) { setResultados([]); return undefined; }
    const abortar = new AbortController();
    const temporizador = setTimeout(() => {
      fetch(`/api/articulos?q=${encodeURIComponent(consulta)}`, { signal: abortar.signal })
        .then((respuesta) => { if (!respuesta.ok) throw new Error(); return respuesta.json(); })
        .then((datos) => { setResultados(datos); setError(""); })
        .catch((fallo) => { if (fallo.name !== "AbortError") { setResultados([]); setError("No se han podido buscar artículos."); } });
    }, 250);
    return () => { clearTimeout(temporizador); abortar.abort(); };
  }, [texto]);
  return <div className="space-y-1 text-sm"><label>Artículo opcional<input className={`${campo} mt-1`} placeholder="Buscar por descripción o código" value={texto} onChange={(evento) => setTexto(evento.target.value)} /></label>{valor && <button type="button" className="block text-blue-700 underline" onClick={() => onElegir(null)}>Quitar referencia al artículo</button>}{error && <p role="alert" className="text-rose-700">{error}</p>}{resultados.length > 0 && <div className="max-h-40 overflow-auto rounded border">{resultados.map((articulo) => <button type="button" key={articulo._id} className="block w-full p-2 text-left hover:bg-slate-100" onClick={() => { onElegir(articulo); setTexto(""); setResultados([]); }}>{articulo.codigo ? `${articulo.codigo} · ` : ""}{articulo.descripcion}</button>)}</div>}</div>;
}

function PanelCarpinteria({ lista, estadoFiltro, setEstadoFiltro, abrir }) {
  const activos = lista.filter((item) => !item.archivado);
  const conteos = activos.reduce((totales, item) => {
    totales[item.estado] = (totales[item.estado] ?? 0) + 1;
    return totales;
  }, Object.create(null));
  const ahora = new Date();
  const hoy = fechaInput(new Date(ahora.getTime() - ahora.getTimezoneOffset() * 60000).toISOString());
  const conFecha = activos.filter((item) => item.estado !== "terminado" && item.fechaPrevista)
    .sort((primero, segundo) => fechaInput(primero.fechaPrevista).localeCompare(fechaInput(segundo.fechaPrevista)));
  const vencidos = conFecha.filter((item) => fechaInput(item.fechaPrevista) < hoy);
  const proximos = conFecha.filter((item) => fechaInput(item.fechaPrevista) >= hoy);
  const indicadores = [["", "Total sin archivar", activos.length], ...Object.entries(estados).map(([clave, nombre]) => [clave, nombre, conteos[clave] ?? 0])];

  return <section aria-labelledby="panel-carpinteria" className="panel space-y-4 p-5">
    <div>
      <h2 id="panel-carpinteria" className="text-lg font-semibold">Panel de carpintería</h2>
      <p className="text-sm text-slate-600">Totales de trabajos sin archivar, independientemente de la búsqueda. Pulsa un estado para filtrar el listado.</p>
    </div>
    <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
      {indicadores.map(([clave, nombre, cantidad]) => <button key={clave} type="button" aria-pressed={estadoFiltro === clave}
        onClick={() => setEstadoFiltro(clave)}
        className={`rounded-lg border px-3 py-2 text-left hover:border-amber-600 ${estadoFiltro === clave ? "border-amber-600 bg-amber-50" : "border-slate-200"}`}>
        <span className="block text-2xl font-semibold tabular-nums">{cantidad}</span>
        <span className="block text-sm text-slate-700">{nombre}</span>
      </button>)}
    </div>
    <div className="grid gap-3 md:grid-cols-2">
      {[["Trabajos atrasados", vencidos, "No hay trabajos atrasados."], ["Próximas fechas previstas", proximos, "No hay trabajos pendientes con fecha prevista."]].map(([titulo, trabajos, vacio]) => <div key={titulo} className="rounded-lg border border-slate-200 p-3">
        <h3 className="font-semibold">{titulo} <span className="text-sm font-normal text-slate-600">({trabajos.length})</span></h3>
        {trabajos.length ? <ul className="max-h-44 divide-y overflow-y-auto">{trabajos.map((item) => <li key={item._id}>
          <button type="button" className="flex w-full flex-wrap justify-between gap-x-3 py-2 text-left text-sm hover:bg-slate-50" onClick={() => abrir(item._id)}>
            <span className="min-w-0 break-words"><strong>{item.titulo}</strong><span className="block text-slate-600">{item.cliente?.nombre ?? "Cliente no disponible"} · {estados[item.estado]}</span></span>
            <time dateTime={fechaInput(item.fechaPrevista)}>{formatoFecha.format(new Date(item.fechaPrevista))}</time>
          </button>
        </li>)}</ul> : <p className="mt-1 text-sm text-slate-600">{vacio}</p>}
      </div>)}
    </div>
  </section>;
}

export default function CarpinteriaPage() {
  const [lista, setLista] = useState([]);
  const [listaCargada, setListaCargada] = useState(false);
  const [clientes, setClientes] = useState([]);
  const [trabajo, setTrabajo] = useState(null);
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [busqueda, setBusqueda] = useState("");
  const [estadoFiltro, setEstadoFiltro] = useState("");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [archivados, setArchivados] = useState(false);
  const [resumen, setResumen] = useState(null);
  const [modificado, setModificado] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const [trabajos, clientesDatos] = await Promise.all([
        peticion(`/api/carpinteria/trabajos${archivados ? "?archivados=1" : ""}`),
        peticion("/api/clientes"),
      ]);
      setLista(trabajos);
      setListaCargada(true);
      setClientes(Array.isArray(clientesDatos) ? clientesDatos : clientesDatos.clientes ?? []);
      setError("");
    } catch (fallo) { setError(fallo.message); }
  }, [archivados]);

  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => {
    if (!modificado) return undefined;
    const avisar = (evento) => { evento.preventDefault(); evento.returnValue = ""; };
    window.addEventListener("beforeunload", avisar);
    return () => window.removeEventListener("beforeunload", avisar);
  }, [modificado]);

  function establecerDetalle(datos) {
    setResumen(datos.resumenCostes);
    setModificado(false);
    setTrabajo({ ...datos, cliente: datos.cliente?._id ?? datos.cliente, fechaPrevista: fechaInput(datos.fechaPrevista), fechaMontaje: fechaInput(datos.fechaMontaje) });
  }

  async function abrir(id) {
    try {
      const datos = await peticion(`/api/carpinteria/trabajos/${id}`);
      establecerDetalle(datos);
      setError("");
    } catch (fallo) { setError(fallo.message); }
  }

  async function aceptarTrabajo() {
    if (modificado) { setError("Guarda los cambios antes de aceptar el trabajo."); return; }
    setOcupado(true);
    try {
      const datos = await peticion(`/api/carpinteria/trabajos/${trabajo._id}/aceptar`, { method: "POST" });
      establecerDetalle(datos);
    } catch (fallo) { setError(fallo.message); }
    finally { setOcupado(false); }
  }

  function actualizar(nombre, valor) { setModificado(true); setTrabajo((actual) => ({ ...actual, [nombre]: valor })); }
  function fila(nombre, indice, campoFila, valor) {
    setModificado(true);
    setResumen(null);
    setTrabajo((actual) => ({ ...actual, ...(nombre === "costes" || nombre === "materiales" ? { costesRealesCompletos: false } : {}), [nombre]: actual[nombre].map((item, posicion) => posicion === indice ? { ...item, [campoFila]: valor } : item) }));
  }
  function elegirArticulo(indice, articulo) {
    setModificado(true);
    setTrabajo((actual) => ({ ...actual, materiales: actual.materiales.map((material, posicion) => posicion === indice ? { ...material, articulo: articulo?._id ?? null, descripcion: material.descripcion || articulo?.descripcion || "", unidad: material.unidad || articulo?.unidad || "" } : material) }));
  }
  function agregar(nombre, valor) { setModificado(true); setResumen(null); setTrabajo((actual) => ({ ...actual, ...(nombre === "costes" || nombre === "materiales" ? { costesRealesCompletos: false } : {}), [nombre]: [...actual[nombre], valor] })); }
  function quitar(nombre, indice) { setModificado(true); setResumen(null); setTrabajo((actual) => ({ ...actual, ...(nombre === "costes" || nombre === "materiales" ? { costesRealesCompletos: false } : {}), [nombre]: actual[nombre].filter((_, posicion) => posicion !== indice) })); }

  async function guardar(evento) {
    evento.preventDefault();
    setOcupado(true);
    try {
      const payload = { ...trabajo, version: trabajo.__v };
      const resultado = await peticion(trabajo._id ? `/api/carpinteria/trabajos/${trabajo._id}` : "/api/carpinteria/trabajos", {
        method: trabajo._id ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      setTrabajo((actual) => ({ ...actual, _id: resultado._id, __v: resultado.__v }));
      setModificado(false);
      await cargar();
      await abrir(resultado._id);
    } catch (fallo) { setError(fallo.message); }
    finally { setOcupado(false); }
  }

  async function adjuntar(evento) {
    if (modificado) { setError("Guarda los cambios antes de adjuntar archivos."); evento.target.value = ""; return; }
    const archivo = evento.target.files?.[0];
    if (!archivo) return;
    setOcupado(true);
    try {
      const datos = new FormData();
      datos.append("archivo", archivo);
      await peticion(`/api/carpinteria/trabajos/${trabajo._id}/documentos`, { method: "POST", body: datos });
      await abrir(trabajo._id);
    } catch (fallo) { setError(fallo.message); }
    finally { evento.target.value = ""; setOcupado(false); }
  }

  async function descargar(documento) {
    try {
      const respuesta = await fetch(`/api/carpinteria/trabajos/${trabajo._id}/documentos/${documento._id}`);
      if (!respuesta.ok) throw new Error("No se ha podido abrir el documento.");
      const enlace = document.createElement("a");
      const url = URL.createObjectURL(await respuesta.blob());
      enlace.href = url;
      enlace.download = documento.nombre;
      enlace.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (fallo) { setError(fallo.message); }
  }

  async function archivar() {
    if (modificado) { setError("Guarda los cambios antes de archivar el trabajo."); return; }
    if (!window.confirm("¿Archivar este trabajo? Se conservarán sus datos y documentos.")) return;
    try {
      await peticion(`/api/carpinteria/trabajos/${trabajo._id}/archivar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: trabajo.__v }) });
      setTrabajo(null);
      await cargar();
    } catch (fallo) { setError(fallo.message); }
  }

  const filtrados = lista.filter((item) => {
    const fecha = fechaInput(item.fechaPrevista);
    return `${item.titulo} ${item.cliente?.nombre ?? ""} ${item.cliente?.codigo ?? ""}`.toLocaleLowerCase("es").includes(busqueda.toLocaleLowerCase("es")) &&
      (!estadoFiltro || item.estado === estadoFiltro) && (!desde || (fecha && fecha >= desde)) && (!hasta || (fecha && fecha <= hasta));
  });
  return <div className="space-y-5">
    <CabeceraPagina titulo="Carpintería" />
    {error && <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</div>}
    {!trabajo ? <>
      {listaCargada && <PanelCarpinteria lista={lista} estadoFiltro={estadoFiltro} setEstadoFiltro={setEstadoFiltro} abrir={abrir} />}
      <section className="space-y-4 rounded-xl border bg-white p-5">
      <div className="flex flex-wrap items-center gap-3"><button className="btn-primary" onClick={() => { setResumen(null); setTrabajo(vacio()); setError(""); }}>Nuevo trabajo</button><input className={`${campo} max-w-sm`} placeholder="Buscar trabajo o cliente" value={busqueda} onChange={(evento) => setBusqueda(evento.target.value)} /><label className="text-sm"><input type="checkbox" checked={archivados} onChange={(evento) => setArchivados(evento.target.checked)} /> Ver archivados</label></div>
      <div className="grid gap-3 sm:grid-cols-3"><label className="text-sm">Estado<select className={`${campo} mt-1`} value={estadoFiltro} onChange={(evento) => setEstadoFiltro(evento.target.value)}><option value="">Todos</option>{Object.entries(estados).map(([clave, nombre]) => <option key={clave} value={clave}>{nombre}</option>)}</select></label><Texto titulo="Fecha prevista desde" type="date" value={desde} onChange={(evento) => setDesde(evento.target.value)} /><Texto titulo="Fecha prevista hasta" type="date" value={hasta} onChange={(evento) => setHasta(evento.target.value)} /></div>
      {filtrados.length === 0 ? <p className="text-sm text-slate-500">No hay trabajos para mostrar.</p> : <div className="divide-y">{filtrados.map((item) => <button key={item._id} type="button" onClick={() => abrir(item._id)} className="flex w-full flex-wrap items-center justify-between gap-2 py-3 text-left hover:bg-slate-50"><span><strong>{item.titulo}</strong><span className="block text-sm text-slate-500">{item.cliente?.nombre ?? "Cliente no disponible"}</span></span><span className="text-sm">{estados[item.estado]}{item.archivado ? " · Archivado" : ""}</span></button>)}</div>}
      </section>
    </> : <form onSubmit={guardar} className="space-y-5">
      <div className="flex flex-wrap gap-2"><button type="button" className="btn-secondary" onClick={() => { if (modificado && !window.confirm("Hay cambios sin guardar. ¿Quieres salir sin guardarlos?")) return; setModificado(false); setTrabajo(null); setError(""); }}>Volver a trabajos</button>{!trabajo.archivado && <button className="btn-primary" disabled={ocupado}>{ocupado ? "Guardando…" : "Guardar trabajo"}</button>}{trabajo._id && trabajo.estado === "pendiente_presupuesto" && !trabajo.archivado && <button type="button" className="btn-secondary" disabled={ocupado} onClick={aceptarTrabajo}>Aceptar trabajo</button>}{trabajo._id && <button type="button" className="btn-secondary" disabled={ocupado} onClick={() => { if (modificado) { setError("Guarda los cambios antes de imprimir."); return; } imprimirCarpinteria(trabajo, clientes.find((cliente) => cliente._id === trabajo.cliente)); }}>Imprimir hoja</button>}{trabajo._id && !trabajo.archivado && <button type="button" className="btn-secondary" onClick={archivar} disabled={ocupado}>Archivar</button>}</div>
      {trabajo.archivado && <p className="rounded-lg bg-amber-50 p-3 text-sm">Trabajo archivado. Consulta disponible en modo lectura.</p>}
      <fieldset disabled={trabajo.archivado || ocupado} className="space-y-5 disabled:opacity-70">
        <section className="space-y-4 rounded-xl border bg-white p-5"><h2 className="font-semibold">Datos del trabajo</h2><div className="grid gap-4 md:grid-cols-2">
          <div className="block text-sm font-medium"><span>Cliente</span><div className="mt-1"><BuscadorEntidad opciones={clientes} valorId={trabajo.cliente} required placeholder="Busca por nombre, NIF o número de cliente" onElegir={(cliente) => actualizar("cliente", cliente?._id ?? "")} /></div></div>
          <Texto titulo="Trabajo" required value={trabajo.titulo} onChange={(evento) => actualizar("titulo", evento.target.value)} />
          <Texto titulo="Dirección del montaje" value={trabajo.direccionMontaje} onChange={(evento) => actualizar("direccionMontaje", evento.target.value)} />
          <label className="block text-sm font-medium">Estado<select className={`${campo} mt-1`} value={trabajo.estado} onChange={(evento) => actualizar("estado", evento.target.value)}>{Object.entries(estados).map(([clave, nombre]) => <option key={clave} value={clave}>{nombre}</option>)}</select></label>
          <Texto titulo="Fecha prevista" type="date" value={trabajo.fechaPrevista} onChange={(evento) => actualizar("fechaPrevista", evento.target.value)} /><Texto titulo="Fecha de montaje" type="date" value={trabajo.fechaMontaje} onChange={(evento) => actualizar("fechaMontaje", evento.target.value)} />
        </div><Area titulo="Descripción" value={trabajo.descripcion} onChange={(evento) => actualizar("descripcion", evento.target.value)} /></section>
        <section className="space-y-4 rounded-xl border bg-white p-5"><div className="flex justify-between gap-2"><h2 className="font-semibold">Medidas y piezas</h2><button type="button" className="btn-secondary" onClick={() => agregar("medidas", { nombre: "", ancho: "", alto: "", fondo: "", unidad: "mm", cantidad: 1, notas: "" })}>Añadir pieza</button></div>
          {trabajo.medidas.map((item, indice) => <div key={item._id ?? indice} className="grid gap-3 rounded-lg border p-3 md:grid-cols-4"><Texto titulo="Pieza o zona" required value={item.nombre} onChange={(evento) => fila("medidas", indice, "nombre", evento.target.value)} />{["ancho", "alto", "fondo", "cantidad"].map((nombre) => <Texto key={nombre} titulo={nombre} type="number" min="0" step="any" value={item[nombre]} onChange={(evento) => fila("medidas", indice, nombre, evento.target.value)} />)}<label className="text-sm">Unidad<select className={`${campo} mt-1`} value={item.unidad} onChange={(evento) => fila("medidas", indice, "unidad", evento.target.value)}>{["mm", "cm", "m"].map((unidad) => <option key={unidad}>{unidad}</option>)}</select></label><Texto titulo="Observaciones" value={item.notas} onChange={(evento) => fila("medidas", indice, "notas", evento.target.value)} /><button type="button" className="text-left text-sm text-rose-700" onClick={() => quitar("medidas", indice)}>Quitar pieza</button></div>)}
        </section>
        {[{ clave: "materiales", titulo: "Materiales y herrajes", tipo: false }, { clave: "costes", titulo: "Mano de obra y otros costes", tipo: true }].map(({ clave, titulo, tipo }) => <section key={clave} className="space-y-4 rounded-xl border bg-white p-5"><div className="flex justify-between gap-2"><h2 className="font-semibold">{titulo}</h2><button type="button" className="btn-secondary" onClick={() => agregar(clave, { descripcion: "", ...(tipo ? { tipo: "mano_obra" } : { unidad: "ud", pendientePedido: false }), cantidadPrevista: "", costeUnitarioPrevisto: "", cantidadReal: "", costeUnitarioReal: "" })}>Añadir línea</button></div>
          {trabajo[clave].map((item, indice) => <div key={item._id ?? indice} className="grid gap-3 rounded-lg border p-3 md:grid-cols-4">{!tipo && <BuscarArticulo valor={item.articulo} onElegir={(articulo) => elegirArticulo(indice, articulo)} />}<Texto titulo="Descripción" required value={item.descripcion} onChange={(evento) => fila(clave, indice, "descripcion", evento.target.value)} />{tipo ? <label className="text-sm">Tipo<select className={`${campo} mt-1`} value={item.tipo} onChange={(evento) => fila(clave, indice, "tipo", evento.target.value)}><option value="mano_obra">Mano de obra (horas)</option><option value="otros">Otros</option></select></label> : <Texto titulo="Unidad" value={item.unidad} onChange={(evento) => fila(clave, indice, "unidad", evento.target.value)} />}{[["cantidadPrevista", "Cantidad prevista"], ["costeUnitarioPrevisto", "Coste unitario previsto sin IVA"], ["cantidadReal", "Cantidad real"], ["costeUnitarioReal", "Coste unitario real sin IVA"]].map(([nombre, tituloCampo]) => <Texto key={nombre} titulo={tituloCampo} type="number" min="0" step="any" value={item[nombre]} onChange={(evento) => fila(clave, indice, nombre, evento.target.value)} />)}{!tipo && <label className="text-sm"><input type="checkbox" checked={item.pendientePedido} onChange={(evento) => fila(clave, indice, "pendientePedido", evento.target.checked)} /> Pendiente de pedir</label>}<Texto titulo="Observaciones" value={item.notas} onChange={(evento) => fila(clave, indice, "notas", evento.target.value)} /><button type="button" className="text-left text-sm text-rose-700" onClick={() => quitar(clave, indice)}>Quitar línea</button></div>)}
        </section>)}
        <section className="space-y-4 rounded-xl border bg-white p-5"><h2 className="font-semibold">Fabricación y montaje</h2><Area titulo="Instrucciones de fabricación" value={trabajo.notasFabricacion} onChange={(evento) => actualizar("notasFabricacion", evento.target.value)} /><Area titulo="Instrucciones de montaje" value={trabajo.notasMontaje} onChange={(evento) => actualizar("notasMontaje", evento.target.value)} /><label className="text-sm"><input type="checkbox" checked={trabajo.costesRealesCompletos} onChange={(evento) => actualizar("costesRealesCompletos", evento.target.checked)} /> He introducido todos los costes reales del trabajo</label>{resumen && <div className="space-y-1 text-sm"><p>Costes previstos conocidos: {importe(resumen.previsto.totalConocido)} sin IVA.{resumen.previsto.lineasPendientes ? ` Faltan datos en ${resumen.previsto.lineasPendientes} líneas.` : ""}</p>{resumen.real.posibleDuplicidad ? <p className="text-amber-800">Costes introducidos: {importe(resumen.real.costesIntroducidos)}; facturas de compra marcadas: {importe(resumen.real.comprasVinculadas)}. No se suman ni se calcula el resultado porque podrían incluir los mismos materiales. Para evitar duplicarlos, deja el coste en un solo lugar.</p> : <p>Costes reales conocidos: {importe(resumen.real.totalConocido)} sin IVA. {resumen.real.lineasPendientes ? `Faltan datos en ${resumen.real.lineasPendientes} líneas.` : resumen.real.completo ? "Costes marcados como completos." : "Costes todavía sin confirmar."}</p>}{resumen.real.vinculacionesIncompletas && <p className="text-amber-800">Hay una vinculación de compra incompleta. El resultado no se mostrará hasta que soporte revise la relación.</p>}{resumen.ventaSinIva !== null && <p>Venta presupuestada: {importe(resumen.ventaSinIva)} sin IVA. {resumen.resultadoSinIva !== null ? `Resultado: ${importe(resumen.resultadoSinIva)} sin IVA.` : "Resultado no disponible hasta completar y revisar los costes."}</p>}</div>}</section>
      </fieldset>
      <DocumentosCarpinteria trabajo={trabajo} peticion={peticion} onActualizar={establecerDetalle} recargar={() => abrir(trabajo._id)} onError={setError} ocupado={ocupado} setOcupado={setOcupado} modificado={modificado} />
      <section className="space-y-3 rounded-xl border bg-white p-5"><h2 className="font-semibold">Fotos y documentos</h2>{trabajo._id ? <>{!trabajo.archivado && <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={adjuntar} disabled={ocupado} />}<ul>{(trabajo.documentos || []).map((documento) => <li key={documento._id}><button type="button" className="text-sm text-blue-700 underline" onClick={() => descargar(documento)}>{documento.nombre}</button></li>)}</ul></> : <p className="text-sm text-slate-500">Guarda el trabajo antes de adjuntar archivos.</p>}</section>
    </form>}
  </div>;
}
