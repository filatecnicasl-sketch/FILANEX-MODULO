import { useEffect, useId, useMemo, useRef, useState } from "react";
import { euros } from "./ui.jsx";
import TextareaAuto from "./TextareaAuto.jsx";
import { enterComoTab } from "../utils/enter-tab.js";

// Totales del documento con el mismo redondeo que el servidor
// (services/totales.js): base e IVA se redondean a céntimos ANTES de
// sumarse, para que el total en pantalla coincida con el guardado.
export function totalesDeLineas(lineas, divisa = "EUR", tipoCambio = 1) {
  let base = 0;
  let iva = 0;
  for (const l of lineas ?? []) {
    if (!l?.descripcion) continue;
    const precio = divisa === "USD" ? (l.precioUnitarioDivisa ?? 0) : (l.precioUnitario ?? 0);
    const bruto = (Number(l.cantidad) || 0) * (Number(precio) || 0);
    const b = bruto * (1 - (Number(l.descuento) || 0) / 100);
    base += b;
    iva += (b * (Number(l.iva) || 0)) / 100;
  }
  base = Math.round(base * 100) / 100;
  iva = Math.round(iva * 100) / 100;
  const totalDivisa = Math.round((base + iva) * 100) / 100;
  const totalEur = divisa === "USD" && tipoCambio > 0
    ? Math.round(totalDivisa * tipoCambio * 100) / 100
    : totalDivisa;
  const baseEur = divisa === "USD" && tipoCambio > 0 ? Math.round(base * tipoCambio * 100) / 100 : base;
  const ivaEur = divisa === "USD" && tipoCambio > 0 ? Math.round(iva * tipoCambio * 100) / 100 : iva;
  return { base, iva, total: totalDivisa, totalEur, baseEur, ivaEur };
}

export const lineaVacia = () => ({
  descripcion: "",
  cantidad: 1,
  precioUnitario: 0,
  precioUnitarioDivisa: 0,
  iva: 21,
});

// Editor de líneas de documento. El campo descripción busca en el catálogo
// de artículos al escribir: al elegir uno rellena precio e IVA (precio de
// venta o de compra según `precio`), y si no existe se puede crear ahí mismo.
// `conTipo` (taller) añade el selector mano de obra / material, que decide
// qué descuento de la aseguradora se aplica al facturar la orden.
// `conGrupo` (taller) activa las imputaciones: las líneas se agrupan por
// trabajo (Chapa, Pintura, o texto libre) con subtotal por grupo, igual que
// las imputaciones de una valoración Audatex. `gruposSugeridos` alimenta el
// desplegable (p.ej. los trabajos marcados en la orden).
// `conDescuento` (compras) añade la columna de % de descuento por línea;
// el importe de la línea y los totales salen ya netos.
export default function EditorLineas({ lineas, setLineas, precio = "venta", conTipo = false, conGrupo = false, gruposSugeridos = [], conDescuento = false, divisa = "EUR", tipoCambio = 1 }) {
  const [resultados, setResultados] = useState(null);
  const [pagina, setPagina] = useState(1);
  const [reintento, setReintento] = useState(0);
  const [activo, setActivo] = useState(-1);
  const [codigosElegidos, setCodigosElegidos] = useState({});
  const idCatalogo = useId();
  const listaRef = useRef(null);
  const [conceptos, setConceptos] = useState([]);
  const [sugerenciasEn, setSugerenciasEn] = useState(null); // índice de línea con el desplegable abierto
  const [creando, setCreando] = useState(null); // { indice, descripcion, precio, iva }
  const [errorAlta, setErrorAlta] = useState(null);
  const [detalleAbierto, setDetalleAbierto] = useState(null); // índice de línea con el textarea de detalle abierto
  const contenedorRef = useRef(null);

  const consulta = sugerenciasEn === null ? null : lineas[sugerenciasEn]?.descripcion?.trim() ?? "";
  const claveConsulta = consulta === null ? null : JSON.stringify([sugerenciasEn, consulta, pagina, reintento]);
  const resultado = claveConsulta !== null && resultados?.clave === claveConsulta ? resultados : null;
  const articulos = resultado?.articulos ?? [];

  useEffect(() => {
    if (claveConsulta === null) return;
    const control = new AbortController();
    const parametros = new URLSearchParams({ q: consulta, pagina });
    const espera = setTimeout(async () => {
      try {
        const respuesta = await fetch(`/api/articulos/buscar?${parametros}`, { signal: control.signal });
        if (!respuesta.ok) throw new Error();
        const datos = await respuesta.json();
        if (!control.signal.aborted) setResultados({ ...datos, clave: claveConsulta });
      } catch {
        if (!control.signal.aborted) setResultados({ clave: claveConsulta, error: true });
      }
    }, 220);
    return () => {
      clearTimeout(espera);
      control.abort();
    };
  }, [claveConsulta, consulta, pagina]);

  useEffect(() => {
    if (activo >= 0) listaRef.current?.children[activo]?.scrollIntoView({ block: "nearest" });
  }, [activo]);

  useEffect(() => {
    // Taller: catálogo de conceptos con código ("1" = Reparar…).
    if (conTipo) {
      fetch("/api/taller/conceptos")
        .then((r) => (r.ok ? r.json() : []))
        .then((lista) => setConceptos(Array.isArray(lista) ? lista : []))
        .catch(() => setConceptos([]));
    }
  }, [conTipo]);

  // Cierra el desplegable al hacer clic fuera.
  useEffect(() => {
    function fuera(e) {
      if (contenedorRef.current && !contenedorRef.current.contains(e.target)) {
        setSugerenciasEn(null);
        setCreando(null);
        setErrorAlta(null);
      }
    }
    document.addEventListener("mousedown", fuera);
    return () => document.removeEventListener("mousedown", fuera);
  }, []);

  function cambiar(i, campo, valor) {
    setLineas((ls) => ls.map((l, j) => (j === i ? { ...l, [campo]: valor } : l)));
  }

  const nuevaLinea = (grupo) => {
    const base = conTipo ? { ...lineaVacia(), tipo: "mano_obra" } : lineaVacia();
    if (conGrupo) base.grupo = grupo ?? "";
    if (conDescuento) base.descuento = 0;
    return base;
  };

  // "Buscar artículo": lleva el foco a una línea vacía (o crea una) y abre el
  // desplegable del catálogo. Es el mismo gesto que escribir en descripción,
  // pero visible para quien no conoce el atajo.
  function buscarArticulo() {
    const vacia = lineas.findIndex((l) => !l.descripcion?.trim() && !l.articulo);
    if (vacia >= 0) {
      const descs = contenedorRef.current?.querySelectorAll("[data-editor-desc]");
      descs?.[vacia]?.focus();
    } else {
      anadirLineaYFoco();
    }
  }

  // Enter en el último campo de la última línea: añade otra y le da el foco.
  function anadirLineaYFoco(grupo) {
    setLineas((ls) => [...ls, nuevaLinea(grupo)]);
    setTimeout(() => {
      const descs = contenedorRef.current?.querySelectorAll("[data-editor-desc]");
      descs?.[descs.length - 1]?.focus();
    }, 0);
  }

  function aplicarArticulo(i, a) {
    const precioBase = precio === "compra" ? a.precioCompra ?? 0 : a.precioVenta ?? 0;
    const cambio = divisa === "USD" && Number(tipoCambio) > 0 ? Number(tipoCambio) : 1;
    setLineas((ls) =>
      ls.map((l, j) =>
        j === i
          ? {
              ...l,
              articulo: a._id,
              descripcion: a.descripcion,
              precioUnitario: precioBase,
              precioUnitarioDivisa: cambio < 1 && cambio > 0
                ? Math.round((precioBase / cambio) * 100) / 100
                : precioBase,
              iva: a.iva ?? 21,
            }
          : l
      )
    );
    setCodigosElegidos((codigos) => ({ ...codigos, [a._id]: a.codigo }));
    setSugerenciasEn(null);
  }

  function abrirCatalogo(indice) {
    setSugerenciasEn(indice);
    setPagina(1);
    setActivo(-1);
    setResultados(null);
  }

  function tecladoCatalogo(evento, indice) {
    if (evento.nativeEvent.isComposing || evento.shiftKey || evento.ctrlKey || evento.altKey || evento.metaKey) return;
    if (evento.key === "Escape" && sugerenciasEn === indice) {
      evento.stopPropagation();
      setSugerenciasEn(null);
      return;
    }
    if (evento.key === "ArrowDown" && sugerenciasEn !== indice) {
      evento.preventDefault();
      abrirCatalogo(indice);
      return;
    }
    if (sugerenciasEn !== indice || !articulos.length) return;
    if (evento.key === "ArrowDown" || (evento.key === "ArrowUp" && activo >= 0)) {
      evento.preventDefault();
      const paso = evento.key === "ArrowDown" ? 1 : -1;
      setActivo(Math.max(-1, Math.min(articulos.length - 1, activo + paso)));
    } else if (evento.key === "Enter" && articulos[activo]) {
      evento.preventDefault();
      evento.stopPropagation();
      aplicarArticulo(indice, articulos[activo]);
    }
  }

  async function crearArticulo() {
    setErrorAlta(null);
    const descripcion = creando.descripcion.trim();
    if (!descripcion) return setErrorAlta("Falta la descripción");
    const precioNum = Number(creando.precio) || 0;
    const cambio = divisa === "USD" && Number(tipoCambio) > 0 ? Number(tipoCambio) : 1;
    const precioEur = cambio < 1 && cambio > 0
      ? Math.round(precioNum * cambio * 100) / 100
      : precioNum;
    try {
      const r = await fetch("/api/articulos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          descripcion,
          precioVenta: precio === "compra" ? 0 : precioEur,
          precioCompra: precio === "compra" ? precioEur : 0,
          iva: Number(creando.iva) || 0,
        }),
      });
      const datos = await r.json();
      if (!r.ok) throw new Error(datos.error || "Error al crear el artículo");
      aplicarArticulo(creando.indice, datos);
      setCreando(null);
    } catch (e) {
      setErrorAlta(e.message);
    }
  }

  // Conceptos de taller que coinciden por código ("1") o por texto ("reparar").
  function conceptosCoincidentes(texto) {
    const q = texto.trim().toLowerCase();
    if (!q) return conceptos.slice(0, 4);
    return conceptos
      .filter((c) => c.codigo?.toLowerCase() === q || c.descripcion?.toLowerCase().startsWith(q))
      .slice(0, 4);
  }

  // Al elegir un concepto se rellena la descripción y la sección; el cursor
  // queda al final para seguir escribiendo el detalle ("Reparar aleta dcha.").
  function aplicarConcepto(i, c) {
    setLineas((ls) =>
      ls.map((l, j) =>
        j === i
          ? {
              ...l,
              codigo: c.codigo,
              descripcion: `${c.descripcion} `,
              seccion: c.seccion,
              tipo: c.seccion === "piezas" ? "material" : "mano_obra",
            }
          : l
      )
    );
  }

  // Sección de la factura de taller: decide el bloque del impreso y, de
  // paso, el tipo (material/mano de obra) que usan los descuentos de la
  // aseguradora.
  function cambiarSeccion(i, valor) {
    setLineas((ls) =>
      ls.map((l, j) =>
        j === i
          ? {
              ...l,
              seccion: valor || undefined,
              ...(valor === "piezas" ? { tipo: "material" } : valor ? { tipo: "mano_obra" } : {}),
            }
          : l
      )
    );
  }

  const importesLinea = (l) => {
    const precio = divisa === "USD" ? (l.precioUnitarioDivisa ?? 0) : (l.precioUnitario ?? 0);
    const bruto = (Number(l.cantidad) || 0) * (Number(precio) || 0);
    const base = bruto * (1 - (Number(l.descuento) || 0) / 100);
    return { base, iva: (base * (Number(l.iva) || 0)) / 100 };
  };

  // Totales del pie: mismo cálculo que se guardará en el servidor.
  const totales = totalesDeLineas(lineas, divisa, tipoCambio);

  // Imputaciones: nombres sugeridos (trabajos de la orden + ya usados).
  const opcionesGrupo = useMemo(() => {
    if (!conGrupo) return [];
    const usados = lineas.map((l) => (l.grupo ?? "").trim()).filter(Boolean);
    return [...new Set([...gruposSugeridos.filter(Boolean), ...usados])];
  }, [conGrupo, gruposSugeridos, lineas]);

  // Secciones agrupadas para el render: "Sin imputación" primero, luego los
  // grupos en orden de aparición. Cada línea conserva su índice original.
  const secciones = useMemo(() => {
    if (!conGrupo) return null;
    const ordenNombres = [];
    const mapa = new Map();
    lineas.forEach((l, i) => {
      const g = (l.grupo ?? "").trim();
      if (!mapa.has(g)) {
        mapa.set(g, []);
        ordenNombres.push(g);
      }
      mapa.get(g).push(i);
    });
    ordenNombres.sort((a, b) => (a === "" ? -1 : b === "" ? 1 : 0));
    return ordenNombres.map((nombre) => {
      const idxs = mapa.get(nombre);
      const sub = idxs.reduce(
        (acc, i) => {
          const { base, iva } = importesLinea(lineas[i]);
          acc.base += base;
          acc.iva += iva;
          return acc;
        },
        { base: 0, iva: 0 }
      );
      return { nombre, idxs, sub };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conGrupo, lineas]);

  function filaLinea(l, i) {
    // Total de la línea con IVA (como en el ticket/documento impreso).
    const { base, iva } = importesLinea(l);
    const totalLinea = base + iva;
    const mostrarCatalogo = sugerenciasEn === i && creando?.indice !== i;
    const codigoElegido = codigosElegidos[l.articulo];
    return (
      <div key={i} className="relative" onBlur={(evento) => {
        if (mostrarCatalogo && !evento.relatedTarget?.closest?.("[data-catalogo-articulos]")) {
          setSugerenciasEn(null);
        }
      }}>
        <div className="grid grid-cols-12 gap-2 items-center">
          <div className={`${conTipo ? (conDescuento ? "col-span-3" : "col-span-4") : conDescuento ? "col-span-4" : "col-span-5"} relative`}>
            {conTipo && l.codigo && (
              <span
                className="absolute left-1.5 top-1/2 -translate-y-1/2 z-10 rounded bg-slate-200 px-1 leading-4 text-[0.625rem] font-bold text-slate-600 num"
                title="Código del concepto de taller"
              >
                {l.codigo}
              </span>
            )}
            <TextareaAuto
              data-editor="linea" data-editor-desc
              placeholder={conTipo ? "Código, descripción o artículo…" : "Descripción o artículo…"}
              value={l.descripcion}
              minRows={1}
              maxRows={10}
              onFocus={() => abrirCatalogo(i)}
              onClick={() => { if (!mostrarCatalogo) abrirCatalogo(i); }}
              onChange={(e) => {
                if (!mostrarCatalogo || e.target.value.trim() !== (l.descripcion ?? "").trim()) abrirCatalogo(i);
                cambiar(i, "descripcion", e.target.value);
              }}
              onKeyDown={(e) => tecladoCatalogo(e, i)}
              aria-label="Descripción o artículo de la línea"
              aria-autocomplete="list"
              aria-controls={mostrarCatalogo ? idCatalogo : undefined}
              aria-activedescendant={mostrarCatalogo && articulos[activo] ? `${idCatalogo}-${activo}` : undefined}
              className={`input w-full text-base sm:text-sm resize-none ${conTipo && l.codigo ? "!pl-8" : ""}`}
              autoComplete="off"
            />
          </div>
          {conTipo && (
            <select
              data-editor="linea"
              value={l.seccion ?? (l.tipo === "material" ? "piezas" : "")}
              onChange={(e) => cambiarSeccion(i, e.target.value)}
              className="col-span-2 input !px-2"
              title="Bloque de la factura de taller (piezas / mano de obra chapa / pintura)"
            >
              <option value="">M. obra</option>
              <option value="mo_chapa">M.O. chapa</option>
              <option value="mo_pintura">M.O. pintura</option>
              <option value="piezas">Piezas</option>
            </select>
          )}
          <input
            data-editor="linea"
            type="number" min="0" step="1" placeholder="Uds."
            value={l.cantidad}
            onChange={(e) => cambiar(i, "cantidad", e.target.value)}
            className="col-span-2 input text-right"
          />
          <input
            data-editor="linea"
            type="number" min="0" step="0.01" placeholder="Precio"
            value={divisa === "USD" ? l.precioUnitarioDivisa : l.precioUnitario}
            onChange={(e) => cambiar(i, divisa === "USD" ? "precioUnitarioDivisa" : "precioUnitario", e.target.value)}
            className="col-span-2 input text-right"
          />
          {conDescuento && (
            <input
              data-editor="linea"
              type="number" min="0" max="100" step="0.1" placeholder="Dto%"
              title="Descuento de la línea en %"
              value={l.descuento ?? 0}
              onChange={(e) => cambiar(i, "descuento", e.target.value)}
              className="col-span-1 input !px-2 text-right"
            />
          )}
          <select
            data-editor="linea"
            value={l.iva}
            onChange={(e) => cambiar(i, "iva", e.target.value)}
            className="col-span-1 input !px-2"
          >
            {[21, 10, 4, 0].map((v) => <option key={v} value={v}>{v}%</option>)}
          </select>
          {!conTipo && (
            <span
              className="col-span-1 text-right text-sm font-semibold text-slate-700 num whitespace-nowrap"
              title="Total de la línea con IVA"
            >
              {divisa === "USD" ? `$${totalLinea.toFixed(2)}` : euros(totalLinea)}
            </span>
          )}
          <button
            onClick={() => setLineas((ls) => ls.filter((_, j) => j !== i))}
            className="col-span-1 text-slate-500 hover:text-red-300 text-center"
            title="Quitar línea"
          >×</button>
        </div>

        {conGrupo && (
          <input
            data-editor="linea"
            list="editor-grupos"
            placeholder="Imputación: Chapa, Pintura… (vacío = sin imputación)"
            value={l.grupo ?? ""}
            onChange={(e) => cambiar(i, "grupo", e.target.value)}
            className="input !py-1 mt-1 w-full sm:w-[46%] sm:min-w-[220px] text-xs"
            title="Grupo de trabajo al que se imputa la línea (subtotal en la orden y en el parte impreso)"
          />
        )}

        {/* Texto extendido bajo la línea (detalle del servicio, alcance…). Se
            imprime bajo la descripción en el documento. Plegable para no
            ensuciar el editor cuando no se usa. */}
        {(l.detalle || detalleAbierto === i) ? (
          <TextareaAuto
            data-editor="linea"
            placeholder="Detalle del servicio (se imprime bajo la línea)…"
            value={l.detalle ?? ""}
            onChange={(e) => cambiar(i, "detalle", e.target.value)}
            className="input !py-1.5 mt-1 w-full text-xs leading-snug whitespace-pre-wrap"
          />
        ) : (
          <button
            type="button"
            onClick={() => setDetalleAbierto(i)}
            className="mt-1 text-[0.6875rem] text-slate-500 hover:text-accent transition-colors"
          >
            + añadir texto bajo la línea
          </button>
        )}

        {/* Sugerencias del catálogo + alta rápida de artículo */}
        {l.articulo && !mostrarCatalogo && (
          <p role="status" className="mt-1 text-xs font-semibold text-emerald-700">Artículo vinculado{codigoElegido ? `: ${codigoElegido}` : " al catálogo"}</p>
        )}
        {mostrarCatalogo && (
          <div data-catalogo-articulos className="mt-1 w-full rounded-lg border border-slate-200 bg-white shadow-lg overflow-hidden">
            {conTipo && conceptosCoincidentes(l.descripcion).length > 0 && (
              <>
                <p className="px-3 pt-2 pb-1 text-[0.625rem] font-bold uppercase tracking-wider text-slate-400">
                  Conceptos de taller
                </p>
                {conceptosCoincidentes(l.descripcion).map((c) => (
                  <button
                    key={c._id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      aplicarConcepto(i, c);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 text-left text-[0.9375rem] sm:text-sm hover:bg-accent/10 transition-colors"
                  >
                    <span className="shrink-0 rounded bg-slate-200 px-1.5 leading-5 text-xs font-bold text-slate-600 num">{c.codigo}</span>
                    <span className="truncate text-slate-700">{c.descripcion}</span>
                    <span className="ml-auto shrink-0 text-[0.625rem] font-semibold uppercase text-slate-400">
                      {c.seccion === "piezas" ? "Piezas" : c.seccion === "mo_pintura" ? "Pintura" : "Chapa"}
                    </span>
                  </button>
                ))}
                <div className="border-t border-slate-100" />
              </>
            )}
            <p role="status" className="px-3 py-2 text-xs text-slate-600">
              {!resultado ? "Buscando artículos…" : resultado.error ? "No se pudo consultar el catálogo." :
                articulos.length ? `Artículos · página ${pagina} · ${articulos.length} resultados` : "No hay artículos que coincidan."}
              {articulos.length > 0 && " · ↓ y Enter para elegir"}
              {resultado?.error && <button type="button" className="ml-2 font-semibold text-accent" onMouseDown={(e) => e.preventDefault()} onClick={() => setReintento((intentos) => intentos + 1)}>Reintentar</button>}
            </p>
            <div id={idCatalogo} ref={listaRef} role="listbox" aria-label="Artículos encontrados" className="max-h-56 overflow-y-auto overscroll-contain divide-y divide-slate-100">
              {articulos.map((a, indice) => (
                <button
                  key={a._id}
                  id={`${idCatalogo}-${indice}`}
                  role="option"
                  aria-selected={indice === activo}
                  type="button"
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => aplicarArticulo(i, a)}
                  className={`w-full flex items-start justify-between gap-3 px-3 py-2 text-left text-sm ${indice === activo ? "bg-sky-100 ring-1 ring-inset ring-sky-500" : "hover:bg-sky-50"}`}
                >
                  <span className="min-w-0 break-words text-slate-800">
                    {a.descripcion}
                    {(a.codigo || a.referenciaProveedor) && <span className="block text-xs text-slate-600 num">{[a.codigo, a.referenciaProveedor].filter(Boolean).join(" · ")}</span>}
                  </span>
                  <span className="shrink-0 text-xs text-slate-600 num">
                    {euros(precio === "compra" ? a.precioCompra ?? 0 : a.precioVenta ?? 0)}
                  </span>
                </button>
              ))}
            </div>
            {(pagina > 1 || resultado?.hayMas) && (
              <div className="flex justify-between gap-2 border-t border-slate-200 px-3 py-2 text-xs font-semibold text-accent">
                {[{ paso: -1, texto: "Anterior", visible: pagina > 1 }, { paso: 1, texto: "Más resultados", visible: resultado?.hayMas }].map(({ paso, texto, visible }) => visible && (
                  <button key={paso} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => {
                    setPagina(pagina + paso);
                    setActivo(-1);
                    setResultados(null);
                    if (listaRef.current) listaRef.current.scrollTop = 0;
                  }}>{texto}</button>
                ))}
              </div>
            )}
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                setCreando({ indice: i, descripcion: l.descripcion, precio: 0, iva: 21 });
                setSugerenciasEn(null);
              }}
              className="w-full px-3 py-2 text-left text-xs font-semibold text-accent hover:bg-accent/10 border-t border-slate-100 transition-colors"
            >
              + Crear artículo{l.descripcion.trim() ? ` «${l.descripcion.trim()}»` : ""}…
            </button>
          </div>
        )}

        {/* Mini-formulario de alta de artículo */}
        {creando?.indice === i && (
          <div className="absolute left-0 top-full z-30 mt-1 w-full sm:w-[46%] min-w-[280px] rounded-lg border border-accent/40 bg-white shadow-xl p-3 space-y-2">
            <p className="text-[0.6875rem] font-semibold text-accent uppercase tracking-wider">
              Nuevo artículo
            </p>
            <input
              autoFocus
              placeholder="Descripción *"
              value={creando.descripcion}
              onChange={(e) => setCreando((c) => ({ ...c, descripcion: e.target.value }))}
              className="input w-full !py-1.5 text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number" min="0" step="0.01"
                placeholder={precio === "compra" ? "Precio de compra" : "Precio de venta"}
                value={creando.precio}
                onChange={(e) => setCreando((c) => ({ ...c, precio: e.target.value }))}
                className="input !py-1.5 text-sm text-right"
              />
              <select
                value={creando.iva}
                onChange={(e) => setCreando((c) => ({ ...c, iva: e.target.value }))}
                className="input !py-1.5 text-sm"
              >
                {[21, 10, 4, 0].map((v) => <option key={v} value={v}>IVA {v}%</option>)}
              </select>
            </div>
            {errorAlta && <p className="text-xs text-red-500">{errorAlta}</p>}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  crearArticulo();
                }}
                className="btn-primary !py-1 !px-3 text-xs"
              >
                Crear y usar
              </button>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  setCreando(null);
                  setErrorAlta(null);
                }}
                className="text-xs text-slate-500 hover:text-slate-800"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2" ref={contenedorRef} onKeyDown={(e) => enterComoTab(e, contenedorRef, () => anadirLineaYFoco())}>
      <label className="text-xs uppercase tracking-wider text-slate-500">
        Líneas <span className="normal-case font-normal">— busca por descripción, código o referencia · ↓ y Enter para elegir</span>
      </label>

      {conGrupo && (
        <datalist id="editor-grupos">
          {opcionesGrupo.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
      )}

      {/* Cabeceras de columna siempre visibles, como en el documento impreso. */}
      {!conGrupo && (
        <div className="hidden sm:grid grid-cols-12 gap-2 text-[0.6875rem] font-semibold uppercase tracking-wider text-slate-500 pb-1 border-b border-slate-200">
          <span className={conTipo ? (conDescuento ? "col-span-3" : "col-span-4") : conDescuento ? "col-span-4" : "col-span-5"}>
            Descripción
          </span>
          {conTipo && <span className="col-span-2">Tipo</span>}
          <span className="col-span-2 text-right">Cant. ud.</span>
          <span className="col-span-2 text-right">Precio</span>
          {conDescuento && <span className="col-span-1 text-right">Dto. %</span>}
          <span className="col-span-1">IVA %</span>
          {!conTipo && <span className="col-span-1 text-right">Total</span>}
          <span className="col-span-1" />
        </div>
      )}

      {conGrupo
        ? secciones.map((sec) => (
            /* Sin overflow-hidden: recortaba el desplegable de sugerencias
               de las últimas líneas del grupo. Las esquinas redondeadas las
               dan la cabecera (arriba) y el propio borde (abajo). */
            <div key={sec.nombre || "_sin"} className="rounded-lg border border-slate-200">
              <div className="flex items-center justify-between gap-2 bg-slate-50 px-3 py-1.5 border-b border-slate-200 rounded-t-[0.45rem]">
                <span className="text-[0.6875rem] font-bold uppercase tracking-wider text-slate-600 truncate">
                  {sec.nombre || "Sin imputación"}
                </span>
                <span className="flex items-center gap-3 shrink-0">
                  <span className="text-[0.6875rem] font-semibold text-slate-500 num">
                    {divisa === "USD" ? `$${(sec.sub.base + sec.sub.iva).toFixed(2)}` : euros(sec.sub.base + sec.sub.iva)}
                  </span>
                  <button
                    type="button"
                    onClick={() => anadirLineaYFoco(sec.nombre)}
                    className="text-[0.6875rem] font-semibold text-accent hover:underline"
                  >
                    + línea
                  </button>
                </span>
              </div>
              <div className="p-2 space-y-2">{sec.idxs.map((i) => filaLinea(lineas[i], i))}</div>
            </div>
          ))
        : lineas.map((l, i) => filaLinea(l, i))}

      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <button
            onClick={() => anadirLineaYFoco()}
            className="btn-ghost !py-1.5 !px-3 text-sm"
          >+ Añadir línea</button>
          {!conGrupo && (
            <button
              onClick={buscarArticulo}
              className="btn-ghost !py-1.5 !px-3 text-sm"
              title="Abre el buscador del catálogo de artículos en una línea"
            >Buscar artículo</button>
          )}
        </div>
        <p className="text-sm text-slate-400">
          Base {divisa === "USD" ? `$${totales.base.toFixed(2)}` : euros(totales.base)} · IVA {divisa === "USD" ? `$${totales.iva.toFixed(2)}` : euros(totales.iva)} ·{" "}
          <span className="text-white font-semibold">
            Total {divisa === "USD" ? `$${totales.total.toFixed(2)}` : euros(totales.total)}
          </span>
          {divisa === "USD" && (
            <span className="ml-2 text-slate-500">≈ {euros(totales.totalEur)}</span>
          )}
        </p>
      </div>
    </div>
  );
}
