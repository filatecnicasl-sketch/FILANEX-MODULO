function linea(documento, etiqueta, valor) {
  if (valor === undefined || valor === null || valor === "") return;
  const parrafo = documento.createElement("p");
  const nombre = documento.createElement("strong");
  nombre.textContent = `${etiqueta}: `;
  parrafo.append(nombre, documento.createTextNode(String(valor)));
  documento.body.append(parrafo);
}

function seccion(documento, titulo) {
  const encabezado = documento.createElement("h2");
  encabezado.textContent = titulo;
  documento.body.append(encabezado);
}

function tabla(documento, titulos, filas) {
  if (!filas.length) return;
  const tablaElemento = documento.createElement("table");
  const cabecera = tablaElemento.createTHead().insertRow();
  for (const titulo of titulos) {
    const celda = documento.createElement("th");
    celda.textContent = titulo;
    cabecera.append(celda);
  }
  const cuerpo = tablaElemento.createTBody();
  for (const fila of filas) {
    const registro = cuerpo.insertRow();
    for (const valor of fila) registro.insertCell().textContent = valor == null || valor === "" ? "—" : String(valor);
  }
  documento.body.append(tablaElemento);
}

export function imprimirCarpinteria(trabajo, cliente) {
  const marco = document.createElement("iframe");
  marco.setAttribute("aria-hidden", "true");
  marco.style.cssText = "position:fixed;left:-10000px;top:0;width:210mm;height:297mm;border:0";
  document.body.append(marco);
  const documento = marco.contentDocument;
  const ventana = marco.contentWindow;
  const estilo = documento.createElement("style");
  estilo.textContent = "@page{size:A4;margin:14mm}body{font:11pt Arial,sans-serif;color:#111}h1{font-size:18pt}h2{font-size:13pt;margin-top:18pt}p{white-space:pre-wrap;overflow-wrap:anywhere}table{width:100%;border-collapse:collapse;table-layout:fixed}thead{display:table-header-group}th,td{border:1px solid #aaa;padding:5px;vertical-align:top;text-align:left;overflow-wrap:anywhere;white-space:pre-wrap}tr{break-inside:avoid}th{background:#eee}h2{break-after:avoid}";
  documento.head.append(estilo);
  const titulo = documento.createElement("h1");
  titulo.textContent = "Hoja de fabricación y montaje";
  documento.body.append(titulo);
  linea(documento, "Trabajo", trabajo.titulo);
  linea(documento, "Cliente", cliente?.nombre);
  linea(documento, "Dirección del montaje", trabajo.direccionMontaje);
  linea(documento, "Fecha prevista", trabajo.fechaPrevista);
  linea(documento, "Fecha de montaje", trabajo.fechaMontaje);
  linea(documento, "Descripción", trabajo.descripcion);
  seccion(documento, "Medidas y piezas");
  tabla(documento, ["Pieza", "Ancho", "Alto", "Fondo", "Unidad", "Cantidad", "Observaciones"], (trabajo.medidas || []).map((medida) => [medida.nombre, medida.ancho, medida.alto, medida.fondo, medida.unidad, medida.cantidad, medida.notas]));
  seccion(documento, "Materiales y herrajes");
  tabla(documento, ["Descripción", "Cantidad prevista", "Unidad", "Pendiente de pedir", "Observaciones"], (trabajo.materiales || []).map((material) => [material.descripcion, material.cantidadPrevista, material.unidad, material.pendientePedido ? "Sí" : "No", material.notas]));
  seccion(documento, "Instrucciones de fabricación");
  linea(documento, "Indicaciones", trabajo.notasFabricacion);
  seccion(documento, "Instrucciones de montaje");
  linea(documento, "Indicaciones", trabajo.notasMontaje);
  ventana.onafterprint = () => marco.remove();
  ventana.focus();
  ventana.print();
}
