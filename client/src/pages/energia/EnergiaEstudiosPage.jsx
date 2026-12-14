import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import CabeceraPagina from "../../components/CabeceraPagina.jsx";
import { InputBusqueda, coincideBusqueda } from "../../components/ui.jsx";
import SelectorContacto from "../../components/SelectorContacto.jsx";
import DetalleFacturaLuz from "./DetalleFacturaLuz.jsx";
import { prepararDetalleFactura } from "./detalleFacturaLuzDatos.js";
import OfertaFacturaPeriodo from "./OfertaFacturaPeriodo.jsx";
import { IconEditar, IconBorrar, IconCobros, IconDocumentos } from "../../components/icons.jsx";
import { cargarClientesLigeros } from "../../lib/clientesLigeros.js";

const ESTADOS = {
  borrador: { label: "Borrador", tono: "bg-slate-400/10 text-slate-400 border-slate-400/30" },
  enviado: { label: "Enviado", tono: "bg-sky-400/10 text-sky-300 border-sky-400/30" },
  aceptado: { label: "Aceptado", tono: "bg-emerald-400/10 text-emerald-300 border-emerald-400/30" },
  rechazado: { label: "Rechazado", tono: "bg-rose-400/10 text-rose-300 border-rose-400/30" },
};

function Badge({ tono, children }) {
  return (
    <span className={`inline-block rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${tono}`}>
      {children}
    </span>
  );
}

const fmtEuro = (n) =>
  new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(n ?? 0);

const seisPeriodos = (tarifa) => /^(3[.,]0|6[.,][1-4])\s*TD/i.test(tarifa?.trim() ?? "");
const VACIO = {
  ofertaPeriodo: {},
  suministroId: "", tipo: "luz", clienteId: "",
  comercializadoraActual: "", tarifaActual: "",
  consumoAnual: "", potenciaPunta: "", potenciaValle: "",
  precioEnergiaActual: "", precioPotenciaPuntaActual: "", precioPotenciaValleActual: "",
  costeAnualActual: "",
  comercializadoraId: "", tarifaPropuesta: "", campanaId: "",
  precioEnergiaPropuesta: "", precioPotenciaPuntaPropuesta: "", precioPotenciaVallePropuesta: "",
  costeAnualPropuesta: "",
  notas: "",
};

// Coste anual a partir de los componentes (si los hay).
function coste(consumo, precioEnergia, pPunta, precioPunta, pValle, precioValle) {
  const e = (Number(consumo) || 0) * (Number(precioEnergia) || 0);
  const p1 = (Number(pPunta) || 0) * (Number(precioPunta) || 0);
  const p2 = (Number(pValle) || 0) * (Number(precioValle) || 0);
  return Math.round((e + p1 + p2) * 100) / 100;
}

// Estudios de ahorro: situación actual frente a propuesta. Si el cliente
// acepta, el programa abre solo el trámite de alta/cambio sobre el CUPS.
export default function EnergiaEstudiosPage() {
  const [lista, setLista] = useState(null);
  const [comercializadoras, setComercializadoras] = useState([]);
  const [suministros, setSuministros] = useState([]);
  const [clientes, setClientes] = useState([]);
  const [campanas, setCampanas] = useState([]);
  const [error, setError] = useState(null);
  const [q, setQ] = useState("");
  const [filtroEstado, setFiltroEstado] = useState("todos");
  const [modal, setModal] = useState(false);
  const [editando, setEditando] = useState(null);
  const [form, setForm] = useState(VACIO);
  const [params] = useSearchParams();
  const [ocrFichero, setOcrFichero] = useState(null);
  const [ocrLeyendo, setOcrLeyendo] = useState(false);
  const [ocrAvisos, setOcrAvisos] = useState([]);
  const [ocrResumen, setOcrResumen] = useState(null);
  const [comparando, setComparando] = useState(false);
  const [comparacion, setComparacion] = useState(null);
  const [comparacionError, setComparacionError] = useState(null);

  const [comparativaPeriodo, setComparativaPeriodo] = useState(null);
  const [calculandoPeriodo, setCalculandoPeriodo] = useState(false);
  const porPeriodos = form.tipo === "luz" && seisPeriodos(form.tarifaActual);
  const facturaReferencia = form.facturaPeriodo ?? suministros.find((suministro) => suministro._id === form.suministroId)?.facturaDetalle;
  const resultadoPeriodo = comparativaPeriodo?.factura === facturaReferencia && comparativaPeriodo?.oferta === form.ofertaPeriodo
    ? comparativaPeriodo.datos : null;

  const filtrada = (lista ?? []).filter((e) => {
    if (filtroEstado !== "todos" && e.estado !== filtroEstado) return false;
    return coincideBusqueda(q, e.cups, e.clienteNombre ?? e.cliente?.nombre, e.comercializadoraActual, e.comercializadoraNombre, e.tarifaActual);
  });

  const enCurso = (lista ?? []).filter((e) => ["borrador", "enviado"].includes(e.estado));
  const ahorroPotencial = enCurso.reduce((a, e) => a + Math.max(0, e.costeAnualPropuesta > 0 ? e.ahorroAnual ?? 0 : 0), 0);

  async function cargar() {
    try {
      const r = await fetch("/api/energia/estudios");
      const datos = await r.json();
      if (!r.ok) throw new Error(datos.error || "Error al cargar");
      setLista(datos);
    } catch (e) {
      setError(e.message);
      setLista([]);
    }
  }

  useEffect(() => {
    cargar();
    fetch("/api/energia/comercializadoras")
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setComercializadoras(Array.isArray(d) ? d : []))
      .catch(() => setComercializadoras([]));
    fetch("/api/energia/suministros")
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setSuministros(Array.isArray(d) ? d : []))
      .catch(() => setSuministros([]));
    cargarClientesLigeros().then((d) => setClientes(Array.isArray(d) ? d : []));
    fetch("/api/energia/campanas?estado=publicada")
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setCampanas(Array.isArray(d) ? d : []))
      .catch(() => setCampanas([]));
  }, []);

  // ?nuevo=<suministroId> → abre el estudio precargado con los datos del CUPS.
  useEffect(() => {
    const nuevo = params.get("nuevo");
    if (!nuevo) return;
    fetch(`/api/energia/estudios/desde-suministro/${nuevo}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        setEditando(null);
        setComparacion(null);
        setComparacionError(null);
        setForm({
          ...VACIO,
          suministroId: d.suministro ?? "",
          tipo: d.tipo ?? "luz",
          clienteId: d.cliente ?? "",
          comercializadoraActual: d.comercializadoraActual ?? "",
          tarifaActual: d.tarifaActual ?? "",
          consumoAnual: d.consumoAnual || "",
          potenciaPunta: d.potenciaPunta || "",
          potenciaValle: d.potenciaValle || "",
          facturaPeriodo: d.facturaDetalle,
        });
        setModal(true);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  function abrirNuevo() {
    setEditando(null);
    setForm(VACIO);
    setComparacion(null);
    setComparacionError(null);
    setModal(true);
  }

  function abrirEdicion(e) {
    setEditando(e);
    setComparacion(null);
    setComparacionError(null);
    setForm({
      suministroId: e.suministro ?? "",
      facturaPeriodo: e.comparativaPeriodo?.factura,
      ofertaPeriodo: e.comparativaPeriodo?.oferta ?? {},
      tipo: e.tipo ?? "luz",
      clienteId: e.cliente?._id ?? e.cliente ?? "",
      comercializadoraActual: e.comercializadoraActual ?? "",
      tarifaActual: e.tarifaActual ?? "",
      consumoAnual: e.consumoAnual || "",
      potenciaPunta: e.potenciaPunta || "",
      potenciaValle: e.potenciaValle || "",
      precioEnergiaActual: e.precioEnergiaActual || "",
      precioPotenciaPuntaActual: e.precioPotenciaPuntaActual || "",
      precioPotenciaValleActual: e.precioPotenciaValleActual || "",
      costeAnualActual: e.costeAnualActual || "",
      comercializadoraId: e.comercializadora ?? "",
      tarifaPropuesta: e.tarifaPropuesta ?? "",
      campanaId: "",
      precioEnergiaPropuesta: e.precioEnergiaPropuesta || "",
      precioPotenciaPuntaPropuesta: e.precioPotenciaPuntaPropuesta || "",
      precioPotenciaVallePropuesta: e.precioPotenciaVallePropuesta || "",
      costeAnualPropuesta: e.costeAnualPropuesta || "",
      notas: e.notas ?? "",
    });
    if (e.comparativaPeriodo) setComparativaPeriodo({ factura: e.comparativaPeriodo.factura, oferta: e.comparativaPeriodo.oferta, datos: e.comparativaPeriodo });
    setModal(true);
  }

  // Cálculo en vivo para la vista previa del modal.
  const costeActualCalc = coste(form.consumoAnual, form.precioEnergiaActual, form.potenciaPunta, form.precioPotenciaPuntaActual, form.potenciaValle, form.precioPotenciaValleActual);
  const costePropuestaCalc = coste(form.consumoAnual, form.precioEnergiaPropuesta, form.potenciaPunta, form.precioPotenciaPuntaPropuesta, form.potenciaValle, form.precioPotenciaVallePropuesta);
  const actualFinal = Number(form.costeAnualActual) > 0 ? Number(form.costeAnualActual) : costeActualCalc;
  const propuestaFinal = Number(form.costeAnualPropuesta) > 0 ? Number(form.costeAnualPropuesta) : costePropuestaCalc;
  const completa = !porPeriodos && actualFinal > 0 && propuestaFinal > 0 && !seisPeriodos(form.tarifaPropuesta) &&
    ["Actual", "Propuesta"].every((lado) => Number(form["costeAnual" + lado]) > 0 || (Number(form.consumoAnual) > 0 &&
      Number(form["precioEnergia" + lado]) > 0 && (form.tipo === "gas" || (Number(form.potenciaPunta) > 0 && Number(form.potenciaValle) > 0 &&
        Number(form["precioPotenciaPunta" + lado]) > 0 && Number(form["precioPotenciaValle" + lado]) > 0))));
  const ahorro = Math.round((actualFinal - propuestaFinal) * 100) / 100;
  const ahorroPct = actualFinal > 0 ? Math.round((ahorro / actualFinal) * 1000) / 10 : 0;

  async function calcularPeriodo() {
    setCalculandoPeriodo(true);
    try {
      const factura = facturaReferencia && prepararDetalleFactura(facturaReferencia);
      const respuesta = await fetch("/api/energia/estudios/comparar-periodo", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ factura, oferta: form.ofertaPeriodo }),
      });
      if (!respuesta.ok) throw new Error("No se pudo calcular la comparativa");
      setComparativaPeriodo({ factura: facturaReferencia, oferta: form.ofertaPeriodo, datos: await respuesta.json() });
    } catch (error) {
      setComparativaPeriodo({ factura: facturaReferencia, oferta: form.ofertaPeriodo, datos: { faltan: [error.message] } });
    } finally {
      setCalculandoPeriodo(false);
    }
  }

  async function guardar(e) {
    e.preventDefault();
    let detalle;
    try {
      if (porPeriodos && facturaReferencia) detalle = prepararDetalleFactura(facturaReferencia);
    } catch (error) {
      alert(error.message);
      return;
    }
    const cuerpo = {
      comparativaPeriodo: porPeriodos ? { factura: detalle, oferta: form.ofertaPeriodo } : undefined,
      suministro: form.suministroId || null,
      tipo: form.tipo,
      cliente: form.clienteId || null,
      comercializadoraActual: form.comercializadoraActual,
      tarifaActual: form.tarifaActual,
      consumoAnual: Number(form.consumoAnual) || 0,
      potenciaPunta: Number(form.potenciaPunta) || 0,
      potenciaValle: Number(form.potenciaValle) || 0,
      precioEnergiaActual: Number(form.precioEnergiaActual) || 0,
      precioPotenciaPuntaActual: Number(form.precioPotenciaPuntaActual) || 0,
      precioPotenciaValleActual: Number(form.precioPotenciaValleActual) || 0,
      costeAnualActual: Number(form.costeAnualActual) || null,
      comercializadora: form.comercializadoraId || null,
      tarifaPropuesta: form.tarifaPropuesta,
      precioEnergiaPropuesta: Number(form.precioEnergiaPropuesta) || 0,
      precioPotenciaPuntaPropuesta: Number(form.precioPotenciaPuntaPropuesta) || 0,
      precioPotenciaVallePropuesta: Number(form.precioPotenciaVallePropuesta) || 0,
      costeAnualPropuesta: Number(form.costeAnualPropuesta) || null,
      notas: form.notas,
    };
    const r = await fetch(`/api/energia/estudios${editando ? `/${editando._id}` : ""}`, {
      method: editando ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cuerpo),
    });
    const datos = await r.json();
    if (r.ok) {
      setModal(false);
      cargar();
    } else alert(datos.error || "Error al guardar");
  }

  async function cambiarEstado(e, estado, texto) {
    if (!window.confirm(texto)) return;
    const r = await fetch(`/api/energia/estudios/${e._id}/estado`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ estado }),
    });
    const datos = await r.json();
    if (r.ok) {
      if (estado === "aceptado") alert("Estudio aceptado. Se ha abierto el trámite de cambio de comercializadora (lo tienes en Energía → Trámites).");
      cargar();
    } else alert(datos.error || "No se pudo cambiar el estado");
  }

  async function borrar(e) {
    if (!window.confirm("¿Borrar este estudio de ahorro?")) return;
    const r = await fetch(`/api/energia/estudios/${e._id}`, { method: "DELETE" });
    if (r.ok) cargar();
    else alert((await r.json()).error || "No se pudo borrar");
  }

  const poner = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const esLuz = form.tipo === "luz";

  // Al elegir una campaña publicada se rellena la propuesta con sus
  // términos (comercializadora, tarifa y precios de energía y potencia).
  function elegirCampana(e) {
    const id = e.target.value;
    setForm((f) => {
      if (!id) return { ...f, campanaId: "" };
      const c = campanas.find((x) => x._id === id);
      if (!c) return { ...f, campanaId: "" };
      return {
        ...f,
        campanaId: id,
        comercializadoraId: c.comercializadora ?? f.comercializadoraId,
        tarifaPropuesta: c.tarifa ?? f.tarifaPropuesta,
        precioEnergiaPropuesta: c.precioEnergia || "",
        precioPotenciaPuntaPropuesta: c.precioPotenciaPunta || "",
        precioPotenciaVallePropuesta: c.precioPotenciaValle || "",
      };
    });
  }

  // Lee la factura del cliente con IA y precarga la situación actual del
  // estudio (comercializadora, tarifa, consumo, potencias y coste anual).
  async function comparar() {
    setComparando(true);
    setComparacionError(null);
    setComparacion(null);
    try {
      const actualFinal = Number(form.costeAnualActual) > 0 ? Number(form.costeAnualActual) : costeActualCalc;
      const r = await fetch("/api/energia/estudios/comparar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tipo: form.tipo,
          tarifaActual: form.tarifaActual,
          consumoAnual: Number(form.consumoAnual) || 0,
          potenciaPunta: Number(form.potenciaPunta) || 0,
          potenciaValle: Number(form.potenciaValle) || 0,
          costeAnualActual: actualFinal,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Error al comparar");
      setComparacion(d);
    } catch (err) {
      setComparacionError(err.message);
    } finally {
      setComparando(false);
    }
  }

  function aplicarOpcion(op) {
    setForm((f) => ({
      ...f,
      comercializadoraId: op.comercializadora || "",
      tarifaPropuesta: op.tarifa || "",
      campanaId: op.campana || "",
      precioEnergiaPropuesta: op.precioEnergia || "",
      precioPotenciaPuntaPropuesta: op.precioPotenciaPunta || "",
      precioPotenciaVallePropuesta: op.precioPotenciaValle || "",
      costeAnualPropuesta: "",
    }));
  }

  async function leerFactura(ev) {
    ev.preventDefault();
    if (!ocrFichero) return;
    setOcrLeyendo(true);
    setOcrAvisos([]);
    setOcrResumen(null);
    try {
      const fd = new FormData();
      fd.append("documento", ocrFichero);
      const r = await fetch("/api/energia/estudios/ocr", { method: "POST", body: fd });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "No se pudo leer la factura");
      const p = d.prefill;
      setForm((f) => ({
        ...f,
        suministroId: p.suministro ?? "",
        facturaPeriodo: d.facturaDetalle,
        ofertaPeriodo: {},
        tipo: p.tipo ?? f.tipo,
        clienteId: p.cliente ?? f.clienteId,
        comercializadoraActual: p.comercializadoraActual ?? f.comercializadoraActual,
        tarifaActual: p.tarifaActual ?? f.tarifaActual,
        consumoAnual: p.consumoAnual ?? f.consumoAnual,
        potenciaPunta: p.potenciaPunta ?? f.potenciaPunta,
        potenciaValle: p.potenciaValle ?? f.potenciaValle,
        costeAnualActual: p.costeAnualActual ?? f.costeAnualActual,
      }));
      setOcrAvisos(d.avisos ?? []);
      setOcrResumen(
        `Factura leída: ${d.factura.titular?.nombre ?? "titular ilegible"} · ${d.factura.comercializadora?.nombre ?? "comercializadora ilegible"}` +
          (!seisPeriodos(p.tarifaActual) && p.costeAnualActual ? ` — coste anual estimado ${fmtEuro(p.costeAnualActual)}` : "")
      );
    } catch (err) {
      setOcrAvisos([err.message]);
    } finally {
      setOcrLeyendo(false);
    }
  }

  return (
    <CabeceraPagina
      titulo="Estudios de ahorro"
      descripcion="Situación actual del cliente frente a tu propuesta. Si acepta, el trámite de cambio se abre solo."
    >
      {error && <div className="panel px-4 py-3 text-sm text-rose-400 mb-3">{error}</div>}

      {lista === null ? (
        <div className="panel px-4 py-10 text-center text-slate-500">Cargando…</div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <InputBusqueda value={q} onChange={setQ} placeholder="Buscar por CUPS, cliente, comercializadora…" />
            <select value={filtroEstado} onChange={(e) => setFiltroEstado(e.target.value)} className="input w-auto">
              <option value="todos">Estado: todos</option>
              <option value="borrador">Borradores</option>
              <option value="enviado">Enviados</option>
              <option value="aceptado">Aceptados</option>
              <option value="rechazado">Rechazados</option>
            </select>
            <div className="ms-auto flex flex-wrap items-center gap-2">
              {enCurso.length > 0 && (
                <span className="rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3 py-1 text-emerald-300 text-sm whitespace-nowrap">
                  Ahorro potencial en curso: <b className="num">{fmtEuro(ahorroPotencial)}/año</b>
                </span>
              )}
              <button onClick={abrirNuevo} className="btn-primary whitespace-nowrap">
                Nuevo estudio
              </button>
            </div>
          </div>

          <div className="panel overflow-x-auto">
            <table className="tabla">
              <thead>
                <tr>
                  <th>Cliente / CUPS</th>
                  <th>Actual</th>
                  <th>Propuesta</th>
                  <th className="text-right">Coste año</th>
                  <th className="text-right">Ahorro</th>
                  <th>Estado</th>
                  <th className="text-right">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filtrada.length === 0 && (
                  <tr>
                    <td colSpan={7} className="text-center text-slate-500 py-8">
                      {lista.length === 0
                        ? "Aún no hay estudios. Pídele la factura al cliente, dale a «Nuevo estudio» y súbela: la IA la lee y rellena la situación actual. (También puedes importarla en Suministros o crearlo a mano)."
                        : "Ningún estudio coincide con esos filtros."}
                    </td>
                  </tr>
                )}
                {filtrada.map((e) => (
                  <tr key={e._id}>
                    <td>
                      <p className="font-medium text-slate-200 whitespace-nowrap">{e.clienteNombre ?? e.cliente?.nombre ?? "Sin cliente"}</p>
                      {e.cups && <p className="num text-xs text-slate-500 whitespace-nowrap">{e.cups}</p>}
                    </td>
                    <td className="text-slate-300 text-sm whitespace-nowrap">
                      {e.comercializadoraActual || "—"}
                      {e.tarifaActual && <p className="text-xs text-slate-500">{e.tarifaActual}</p>}
                    </td>
                    <td className="text-slate-300 text-sm whitespace-nowrap">
                      {e.comercializadoraNombre ?? "—"}
                      {e.tarifaPropuesta && <p className="text-xs text-slate-500">{e.tarifaPropuesta}</p>}
                    </td>
                    <td className="text-right num text-slate-300 whitespace-nowrap">
                      {e.comparativaPeriodo?.factura?.importeTotal != null ? fmtEuro(e.comparativaPeriodo.factura.importeTotal) : e.costeAnualActual > 0 ? fmtEuro(e.costeAnualActual) : "—"}
                      <p className="text-xs text-slate-500">→ {e.comparativaPeriodo?.resultado ? `${fmtEuro(e.comparativaPeriodo.resultado.total)} / periodo` : e.costeAnualPropuesta > 0 ? fmtEuro(e.costeAnualPropuesta) : "—"}</p>
                    </td>
                    <td className="text-right whitespace-nowrap">
                      <p className={`num font-semibold ${e.ahorroAnual > 0 ? "text-emerald-300" : "text-rose-300"}`}>
                        {e.comparativaPeriodo?.resultado ? `${fmtEuro(e.comparativaPeriodo.resultado.diferencia)} / periodo` : e.ahorroAnual == null || (e.costeAnualPropuesta ?? 0) <= 0 ? "Sin calcular" : fmtEuro(e.ahorroAnual)}
                      </p>
                      {e.ahorroPorcentaje != null && e.costeAnualPropuesta > 0 && <p className="text-xs text-slate-500 num">{e.ahorroPorcentaje}%</p>}
                    </td>
                    <td><Badge tono={ESTADOS[e.estado].tono}>{ESTADOS[e.estado].label}</Badge></td>
                    <td className="text-right whitespace-nowrap">
                      {e.estado === "borrador" && e.comercializadora && (e.comparativaPeriodo ? e.comparativaPeriodo.resultado : e.costeAnualActual > 0 && e.costeAnualPropuesta > 0) && (
                        <button
                          onClick={() => cambiarEstado(e, "enviado", "¿Marcar como enviado al cliente?")}
                          className="p-1.5 text-slate-400 hover:text-sky-400"
                          title="Marcar enviado"
                        >
                          <IconDocumentos />
                        </button>
                      )}
                      {e.estado === "enviado" && (
                        <button
                          onClick={() => cambiarEstado(e, "aceptado", "¿El cliente ACEPTA? Se abrirá el trámite de cambio de comercializadora automáticamente.")}
                          className="p-1.5 text-slate-400 hover:text-emerald-400"
                          title="Aceptado: abre el trámite"
                        >
                          <IconCobros />
                        </button>
                      )}
                      {["borrador", "enviado"].includes(e.estado) && (
                        <>
                          <button onClick={() => abrirEdicion(e)} className="p-1.5 text-slate-400 hover:text-sky-400" title="Editar">
                            <IconEditar />
                          </button>
                          <button onClick={() => borrar(e)} className="p-1.5 text-slate-400 hover:text-rose-400" title="Borrar">
                            <IconBorrar />
                          </button>
                        </>
                      )}
                      {e.estado === "aceptado" && (
                        <Link to="/energia/tramites" className="text-xs text-sky-400 hover:underline whitespace-nowrap" title="Ver el trámite abierto">
                          Ver trámite
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* --- Modal crear/editar estudio --- */}
      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setModal(false)}>
          <form
            className="panel max-w-4xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
            onSubmit={guardar}
          >
            <h2 className="text-lg font-bold text-white">{editando ? "Editar estudio" : "Nuevo estudio de ahorro"}</h2>

            {!editando && (
              <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-4">
                <p className="text-sm font-semibold text-sky-300">¿Tienes la factura del cliente?</p>
                <p className="text-xs text-slate-500 mb-2">
                  Súbela (PDF o foto) y la leo con IA: relleno la situación actual —comercializadora,
                  tarifa, consumo, potencias y el desglose cuando la tarifa tiene seis periodos—. Luego solo falta tu propuesta.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="file"
                    accept="application/pdf,image/png,image/jpeg,image/webp"
                    onChange={(e) => setOcrFichero(e.target.files?.[0] ?? null)}
                    className="text-xs text-slate-400 file:mr-2 file:rounded-md file:border-0 file:bg-slate-700 file:px-2 file:py-1 file:text-xs file:text-slate-200"
                  />
                  <button
                    type="button"
                    onClick={leerFactura}
                    disabled={!ocrFichero || ocrLeyendo}
                    className="btn-primary text-xs whitespace-nowrap disabled:opacity-50"
                  >
                    {ocrLeyendo ? "Leyendo factura…" : "Leer factura (IA)"}
                  </button>
                </div>
                {ocrResumen && <p className="mt-2 text-xs text-emerald-300">{ocrResumen}</p>}
                {ocrAvisos.length > 0 && (
                  <ul className="mt-2 list-disc pl-4 text-xs text-amber-300 space-y-0.5">
                    {ocrAvisos.map((a, i) => (
                      <li key={i}>{a}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="grid sm:grid-cols-3 gap-3">
              <label className="text-sm text-slate-400 sm:col-span-2">
                Suministro (CUPS)
                <select value={form.suministroId} onChange={(evento) => {
                  const id = evento.target.value;
                  const suministro = suministros.find((item) => item._id === id);
                  setForm((anterior) => ({ ...anterior, suministroId: id, facturaPeriodo: undefined, ofertaPeriodo: {},
                    ...(suministro ? { tipo: suministro.tipo, tarifaActual: suministro.tarifa ?? "" } : {}) }));
                }} className="input">
                  <option value="">— Sin vincular (estudio sobre CUPS nuevo) —</option>
                  {suministros.map((s) => (
                    <option key={s._id} value={s._id}>
                      {s.cups} — {s.clienteNombre ?? "sin cliente"}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm text-slate-400">
                Tipo
                <select value={form.tipo} onChange={poner("tipo")} className="input">
                  <option value="luz">Luz</option>
                  <option value="gas">Gas</option>
                </select>
              </label>
            </div>

            {porPeriodos && <>
              <details className="rounded-xl border border-white/10 p-3 text-sm" open={!facturaReferencia}>
                <summary className="cursor-pointer font-semibold">Revisar factura de referencia</summary>
                <DetalleFacturaLuz detalle={facturaReferencia} onChange={(facturaPeriodo) => setForm((previo) => ({ ...previo, facturaPeriodo }))} />
              </details>
              <OfertaFacturaPeriodo factura={facturaReferencia} oferta={form.ofertaPeriodo}
                onChange={(ofertaPeriodo) => setForm((previo) => ({ ...previo, ofertaPeriodo }))}
                onCalcular={calcularPeriodo} comparativa={resultadoPeriodo} calculando={calculandoPeriodo} />
            </>}

            {!form.suministroId && (
              <div className="text-sm text-slate-400 sm:w-1/2">
                Cliente
                <SelectorContacto
                  tipo="cliente"
                  contactos={clientes}
                  valor={form.clienteId}
                  onChange={(id) => setForm((f) => ({ ...f, clienteId: id ?? "" }))}
                />
              </div>
            )}

            <div className="grid lg:grid-cols-2 gap-4">
              {/* Situación actual */}
              <div className="rounded-xl border border-slate-600/40 p-4 space-y-3">
                <p className="text-sm font-semibold text-slate-300">Situación actual</p>
                <div className="grid grid-cols-2 gap-3">
                  <label className="text-sm text-slate-400">
                    Comercializadora
                    <input value={form.comercializadoraActual} onChange={poner("comercializadoraActual")} className="input" placeholder="La que tiene hoy" />
                  </label>
                  <label className="text-sm text-slate-400">
                    Tarifa
                    <input value={form.tarifaActual} onChange={poner("tarifaActual")} className="input" placeholder={esLuz ? "2.0TD…" : "RL.2…"} />
                  </label>
                  {!porPeriodos && <>
                  <label className="text-sm text-slate-400">
                    Consumo anual (kWh)
                    <input value={form.consumoAnual} onChange={poner("consumoAnual")} className="input num" inputMode="decimal" />
                  </label>
                  <label className="text-sm text-slate-400">
                    Precio energía (€/kWh)
                    <input value={form.precioEnergiaActual} onChange={poner("precioEnergiaActual")} className="input num" inputMode="decimal" />
                  </label>
                  {esLuz && (
                    <>
                      <label className="text-sm text-slate-400">
                        Potencia punta (kW)
                        <input value={form.potenciaPunta} onChange={poner("potenciaPunta")} className="input num" inputMode="decimal" />
                      </label>
                      <label className="text-sm text-slate-400">
                        Potencia valle (kW)
                        <input value={form.potenciaValle} onChange={poner("potenciaValle")} className="input num" inputMode="decimal" />
                      </label>
                      <label className="text-sm text-slate-400">
                        €/kW·año punta
                        <input value={form.precioPotenciaPuntaActual} onChange={poner("precioPotenciaPuntaActual")} className="input num" inputMode="decimal" />
                      </label>
                      <label className="text-sm text-slate-400">
                        €/kW·año valle
                        <input value={form.precioPotenciaValleActual} onChange={poner("precioPotenciaValleActual")} className="input num" inputMode="decimal" />
                      </label>
                    </>
                  )}
                  <label className="text-sm text-slate-400 col-span-2">
                    Coste anual actual (€) <span className="text-xs text-slate-500">— vacío = se calcula con los componentes</span>
                    <input value={form.costeAnualActual} onChange={poner("costeAnualActual")} className="input num" inputMode="decimal" placeholder={costeActualCalc > 0 ? String(costeActualCalc) : "De la factura real del cliente"} />
                  </label>
                  </>}
                </div>
              </div>

              {/* Propuesta */}
              <div className="rounded-xl border border-emerald-500/30 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-emerald-300">Tu propuesta</p>
                  <button
                    type="button"
                    onClick={comparar}
                    disabled={porPeriodos || comparando || !form.consumoAnual}
                    className="btn-primary text-xs whitespace-nowrap disabled:opacity-50"
                    title="Comparar automáticamente todas las campañas publicadas"
                  >
                    {comparando ? "Comparando…" : "Comparar campañas"}
                  </button>
                </div>
                {!porPeriodos && campanas.filter((c) => c.tipo === form.tipo && !seisPeriodos(c.tarifa)).length > 0 && (
                  <label className="text-sm text-slate-400 block">
                    Usar campaña de precios
                    <select value={form.campanaId} onChange={elegirCampana} className="input">
                      <option value="">— Precios a mano —</option>
                      {campanas
                        .filter((c) => c.tipo === form.tipo && !seisPeriodos(c.tarifa))
                        .map((c) => (
                          <option key={c._id} value={c._id}>
                            {c.comercializadoraNombre ?? c.comercializadora?.nombre ?? "—"}
                            {c.nombre ? ` · ${c.nombre}` : ""}
                            {c.precioEnergia ? ` — ${c.precioEnergia} €/kWh` : ""}
                          </option>
                        ))}
                    </select>
                    <span className="block mt-1 text-xs text-slate-500">
                      Las campañas publicadas en Energía → Campañas rellenan solas estos precios.
                    </span>
                  </label>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <label className="text-sm text-slate-400">
                    Comercializadora{!porPeriodos && " *"}
                    <select value={form.comercializadoraId} onChange={poner("comercializadoraId")} className="input" required={!porPeriodos}>
                      <option value="">— Elige —</option>
                      {comercializadoras.map((c) => (
                        <option key={c._id} value={c._id}>{c.nombre}</option>
                      ))}
                    </select>
                  </label>
                  <label className="text-sm text-slate-400">
                    Tarifa propuesta
                    <input value={form.tarifaPropuesta} onChange={poner("tarifaPropuesta")} className="input" />
                  </label>
                  {!porPeriodos && <>
                  <label className="text-sm text-slate-400">
                    Precio energía (€/kWh)
                    <input value={form.precioEnergiaPropuesta} onChange={poner("precioEnergiaPropuesta")} className="input num" inputMode="decimal" />
                  </label>
                  {esLuz && (
                    <>
                      <label className="text-sm text-slate-400">
                        €/kW·año punta
                        <input value={form.precioPotenciaPuntaPropuesta} onChange={poner("precioPotenciaPuntaPropuesta")} className="input num" inputMode="decimal" />
                      </label>
                      <label className="text-sm text-slate-400">
                        €/kW·año valle
                        <input value={form.precioPotenciaVallePropuesta} onChange={poner("precioPotenciaVallePropuesta")} className="input num" inputMode="decimal" />
                      </label>
                    </>
                  )}
                  <label className="text-sm text-slate-400 col-span-2">
                    Coste anual propuesta (€) <span className="text-xs text-slate-500">— vacío = se calcula</span>
                    <input value={form.costeAnualPropuesta} onChange={poner("costeAnualPropuesta")} className="input num" inputMode="decimal" placeholder={costePropuestaCalc > 0 ? String(costePropuestaCalc) : ""} />
                  </label>
                  </>}
                </div>
              </div>
            </div>

            {/* Vista previa del ahorro */}
            {!porPeriodos && (completa ? <div className={`rounded-xl border p-4 flex flex-wrap items-center justify-between gap-3 ${ahorro > 0 ? "border-emerald-500/40 bg-emerald-500/5" : "border-slate-600/40"}`}>
              <div className="text-sm text-slate-400">
                Coste anual: <b className="num text-slate-200">{fmtEuro(actualFinal)}</b> → <b className="num text-emerald-300">{fmtEuro(propuestaFinal)}</b>
              </div>
              <div className="text-right">
                <p className={`text-xl font-bold num ${ahorro > 0 ? "text-emerald-300" : "text-slate-300"}`}>
                  {ahorro > 0 ? `Ahorro ${fmtEuro(ahorro)}/año` : fmtEuro(ahorro)}
                </p>
                {actualFinal > 0 && <p className="text-xs text-slate-500 num">{ahorroPct}% sobre su factura actual</p>}
              </div>
            </div> : <p className="text-sm text-amber-600">Faltan datos para calcular el ahorro.</p>)}

            {/* Comparador automático de campañas */}
            {comparacionError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/5 p-3 text-sm text-rose-300">
                {comparacionError}
              </div>
            )}
            {comparacion?.mensaje && !comparacion?.mejores && <p className="text-sm">{comparacion.mensaje}</p>}
            {!porPeriodos && comparacion?.mejores && (
              <div className="space-y-3">
                <p className="text-sm font-semibold text-slate-300">Propuestas recomendadas según campañas publicadas</p>
                <div className="grid md:grid-cols-3 gap-3">
                  {[
                    { key: "mejorPrecio", label: "Mejor precio", desc: "Máximo ahorro para el cliente", color: "emerald" },
                    { key: "mayorComision", label: "Mayor comisión", desc: "Más ingreso para ti (1.º año)", color: "amber" },
                    { key: "intermedia", label: "Intermedia", desc: "Equilibrio ahorro / comisión", color: "sky" },
                  ].map(({ key, label, desc, color }) => {
                    const op = comparacion.mejores[key];
                    if (!op) return null;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => aplicarOpcion(op)}
                        className={`rounded-xl border p-4 text-left transition hover:brightness-110 bg-${color}-500/5 border-${color}-500/30`}
                      >
                        <p className={`text-sm font-bold text-${color}-300`}>{label}</p>
                        <p className="text-xs text-slate-400 mb-2">{desc}</p>
                        <p className="text-sm text-slate-200 font-medium">{op.comercializadoraNombre}</p>
                        <p className="text-xs text-slate-500">{op.tarifa || op.campanaNombre}</p>
                        <div className="mt-2 space-y-1 text-xs">
                          <p className="text-slate-300">Coste: <span className="num">{fmtEuro(op.costeAnualPropuesta)}/año</span></p>
                          <p className="text-emerald-300">Ahorro: <span className="num">{fmtEuro(op.ahorroAnual)}/año</span></p>
                          <p className="text-amber-300">Comisión 1.º año: <span className="num">{fmtEuro(op.comisionPrimerAno)}</span></p>
                        </div>
                        <p className="mt-2 text-xs text-slate-500">Haz clic para aplicar esta propuesta</p>
                      </button>
                    );
                  })}
                </div>
                {comparacion.mensaje && <p className="text-xs text-slate-500">{comparacion.mensaje}</p>}
              </div>
            )}

            <label className="text-sm text-slate-400 block">
              Notas
              <textarea value={form.notas} onChange={poner("notas")} className="input" rows={2} placeholder="Condiciones especiales, permanencia, observaciones para el cliente…" />
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModal(false)} className="btn-ghost">Cancelar</button>
              <button type="submit" className="btn-primary">Guardar</button>
            </div>
          </form>
        </div>
      )}
    </CabeceraPagina>
  );
}
