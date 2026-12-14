import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import BuscadorEntidad from "./BuscadorEntidad.jsx";

const campo = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";
const dinero = (valor) => new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(valor ?? 0);
const fecha = (valor) => valor ? new Date(valor).toLocaleDateString("es-ES") : "Sin fecha";
const tiposCompra = [["pedido", "Pedidos de compra"], ["albaran", "Albaranes de compra"], ["factura", "Facturas de compra"]];

export default function DocumentosCarpinteria({ trabajo, peticion, onActualizar, recargar, onError, ocupado, setOcupado, modificado }) {
  const [presupuestos, setPresupuestos] = useState([]);
  const [presupuestoId, setPresupuestoId] = useState("");
  const [disponibles, setDisponibles] = useState({ pedido: [], albaran: [], factura: [] });
  const [seleccion, setSeleccion] = useState({ pedido: "", albaran: "", factura: "" });
  const [descripcion, setDescripcion] = useState(trabajo.titulo);
  const [precio, setPrecio] = useState("");
  const [iva, setIva] = useState(21);

  useEffect(() => {
    if (!trabajo._id || trabajo.archivado) return;
    let vivo = true;
    const consultas = [peticion(`/api/carpinteria/presupuestos-disponibles?cliente=${trabajo.cliente}`), ...tiposCompra.map(([tipo]) => peticion(`/api/carpinteria/compras-disponibles/${tipo}?trabajo=${trabajo._id}`))];
    Promise.all(consultas).then(([nuevosPresupuestos, ...nuevasCompras]) => {
      if (!vivo) return;
      setPresupuestos(nuevosPresupuestos);
      setDisponibles(Object.fromEntries(tiposCompra.map(([tipo], indice) => [tipo, nuevasCompras[indice]])));
    }).catch((fallo) => { if (vivo) onError(fallo.message); });
    return () => { vivo = false; };
  }, [trabajo._id, trabajo.cliente, trabajo.presupuesto?._id, trabajo.compras, trabajo.archivado, peticion, onError]);

  async function operacion(url, opciones = {}) {
    if (modificado) { onError("Guarda los cambios antes de modificar los documentos vinculados."); return; }
    setOcupado(true);
    try {
      const datos = await peticion(url, { headers: { "Content-Type": "application/json" }, ...opciones });
      onActualizar(datos);
      setPresupuestoId("");
      setSeleccion({ pedido: "", albaran: "", factura: "" });
      onError("");
    } catch (fallo) { onError(fallo.message); }
    finally { setOcupado(false); }
  }

  async function aceptarPresupuesto() {
    if (modificado) { onError("Guarda los cambios antes de aceptar el presupuesto."); return; }
    setOcupado(true);
    try {
      await peticion(`/api/presupuestos/${trabajo.presupuesto._id}/estado`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ estado: "aceptado" }) });
      await recargar();
    } catch (fallo) { onError(fallo.message); }
    finally { setOcupado(false); }
  }

  function crearPresupuesto(evento) {
    evento.preventDefault();
    operacion(`/api/carpinteria/trabajos/${trabajo._id}/presupuesto`, { method: "POST", body: JSON.stringify({ lineas: [{ descripcion, cantidad: 1, precioUnitario: precio, iva }] }) });
  }

  const opcionesPresupuestos = presupuestos.map((presupuesto) => ({ _id: presupuesto._id, nombre: `${presupuesto.serieNumero || "Sin número"} · ${dinero(presupuesto.total)} · ${presupuesto.estado}` }));
  return <section className="space-y-5 rounded-xl border bg-white p-5">
    <h2 className="font-semibold">Presupuesto, ventas y compras</h2>
    {!trabajo._id ? <p className="text-sm text-slate-500">Guarda el trabajo para crear o vincular documentos.</p> : <>
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">Presupuesto</h3>
        {trabajo.presupuesto ? <div className="space-y-2 text-sm">
          <p><strong>{trabajo.presupuesto.serieNumero || "Sin número"}</strong> · {trabajo.presupuesto.estado} · {dinero(trabajo.presupuesto.total)}</p>
          <Link className="inline-block text-blue-700 underline" to={`/presupuestos?seleccionar=${trabajo.presupuesto._id}`}>Ver presupuesto</Link>
          {["borrador", "enviado"].includes(trabajo.presupuesto.estado) && <button type="button" className="btn-secondary block" disabled={ocupado} onClick={aceptarPresupuesto}>Marcar presupuesto como aceptado</button>}
        </div> : !trabajo.archivado && <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-2"><div className="min-w-60 flex-1"><span className="text-sm font-medium">Presupuesto del mismo cliente</span><BuscadorEntidad opciones={opcionesPresupuestos} valorId={presupuestoId} onElegir={(presupuesto) => setPresupuestoId(presupuesto?._id ?? "")} placeholder="Buscar por número, importe o estado" /></div><button type="button" className="btn-secondary" disabled={!presupuestoId || ocupado} onClick={() => operacion(`/api/carpinteria/trabajos/${trabajo._id}/presupuesto`, { method: "PUT", body: JSON.stringify({ presupuestoId }) })}>Vincular presupuesto</button></div>
          <div className="grid gap-3 rounded-lg bg-slate-50 p-3 sm:grid-cols-[2fr_1fr_1fr_auto]">
            <label className="text-sm">Descripción<input className={`${campo} mt-1`} value={descripcion} onChange={(evento) => setDescripcion(evento.target.value)} /></label>
            <label className="text-sm">Importe sin IVA<input className={`${campo} mt-1`} type="number" min="0" step="0.01" value={precio} onChange={(evento) => setPrecio(evento.target.value)} /></label>
            <label className="text-sm">IVA %<input className={`${campo} mt-1`} type="number" min="0" step="0.01" value={iva} onChange={(evento) => setIva(evento.target.value)} /></label>
            <button type="button" className="btn-primary self-end" disabled={ocupado || !descripcion.trim() || precio === ""} onClick={crearPresupuesto}>Crear presupuesto</button>
          </div>
        </div>}
      </div>
      {(trabajo.albaranes?.length > 0 || trabajo.facturas?.length > 0) && <div className="space-y-2 text-sm">
        <h3 className="font-semibold">Albaranes, facturas y cobros</h3>
        {trabajo.albaranes?.map((albaran) => <p key={albaran._id}><Link className="text-blue-700 underline" to={`/albaranes?abrir=${albaran._id}`}>Albarán {albaran.serieNumero}</Link> · {albaran.estado} · {dinero(albaran.total)}</p>)}
        {trabajo.facturas?.map((factura) => <div key={factura._id} className="rounded-lg border p-3"><Link className="text-blue-700 underline" to={`/ventas?abrir=${factura._id}`}>{factura.rectifica ? "Rectificativa" : "Factura"} {factura.serieNumero || "borrador"}</Link><p>{factura.estado} · Total {dinero(factura.total)} · Cobrado {dinero(factura.cobrado)} · {factura.pendienteCobro == null ? "Pendiente de cobro: consultar en Tesorería" : `Pendiente ${dinero(factura.pendienteCobro)}`}</p><p className="text-slate-500">Vencimiento: {fecha(factura.vencimiento)}. Los cobros se registran desde Tesorería o desde la factura.</p></div>)}
      </div>}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">Compras relacionadas</h3>
        <p className="text-sm text-slate-500">Vincular un documento no crea pedidos ni modifica existencias. Solo puedes añadir al coste real las facturas de compra validadas que marques expresamente.</p>
        {trabajo.compras?.map((compra) => <div key={`${compra.tipo}:${compra._id}`} className="flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm"><strong>{compra.referencia}</strong><Link className="text-blue-700 underline" to={compra.ruta}>Ver listado de {compra.tipo === "pedido" ? "pedidos" : compra.tipo === "albaran" ? "albaranes" : "facturas"} de compra</Link><span>{compra.proveedor?.nombre || "Proveedor no disponible"} · {dinero(compra.total)}</span>{compra.tipo === "factura" && compra.estado === "validada" && !trabajo.archivado && <label><input type="checkbox" checked={compra.contabilizado} disabled={ocupado} onChange={(evento) => operacion(`/api/carpinteria/trabajos/${trabajo._id}/compras`, { method: "PUT", body: JSON.stringify({ tipo: compra.tipo, compraId: compra._id, vincular: true, contabilizar: evento.target.checked }) })} /> Incluir base sin IVA en coste real</label>}{!trabajo.archivado && <button type="button" className="text-rose-700" disabled={ocupado} onClick={() => operacion(`/api/carpinteria/trabajos/${trabajo._id}/compras`, { method: "PUT", body: JSON.stringify({ tipo: compra.tipo, compraId: compra._id, vincular: false }) })}>Desvincular</button>}</div>)}
        {!trabajo.archivado && tiposCompra.map(([tipo, titulo]) => <div key={tipo} className="flex flex-wrap items-end gap-2"><label className="min-w-60 flex-1 text-sm">{titulo}<select className={`${campo} mt-1`} value={seleccion[tipo]} onChange={(evento) => setSeleccion((actual) => ({ ...actual, [tipo]: evento.target.value }))}><option value="">Elige un documento existente</option>{disponibles[tipo].map((documento) => <option key={documento._id} value={documento._id}>{documento.referencia} · {documento.proveedor?.nombre || "Sin proveedor"} · {dinero(documento.total)}</option>)}</select></label><button type="button" className="btn-secondary" disabled={!seleccion[tipo] || ocupado} onClick={() => operacion(`/api/carpinteria/trabajos/${trabajo._id}/compras`, { method: "PUT", body: JSON.stringify({ tipo, compraId: seleccion[tipo], vincular: true }) })}>Vincular</button></div>)}
      </div>
    </>}
  </section>;
}
