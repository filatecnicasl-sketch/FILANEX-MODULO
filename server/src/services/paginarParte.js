export function paginarParte(contenedor) {
  const paginas = Array.from(contenedor.querySelectorAll('[data-parte-pagina="1"]'));
  for (const primera of paginas) {
    if (primera.dataset.partePaginada) continue;
    const selectores = '[data-parte-flujo="1"], [data-parte-tipo="table"]';
    const areas = Array.from(primera.querySelectorAll(selectores));
    if (!areas.length) continue;
    const base = primera.cloneNode(true);
    const medidas = areas.map(area => ({ ancho: area.clientWidth, alto: area.clientHeight }));
    const estados = areas.map(area => {
      const tabla = area.querySelector('table');
      if (tabla) return { tipo: 'tabla', filas: Array.from(tabla.querySelectorAll('tbody > tr')).map(fila => fila.cloneNode(true)) };
      const texto = area.querySelector('[data-parte-texto]') ?? area;
      return { tipo: 'texto', pendiente: texto.hasAttribute('data-parte-texto') ? texto.textContent ?? '' : texto.innerText ?? texto.textContent ?? '', subrayados: Array.from(texto.querySelectorAll('u')).map(nodo => nodo.textContent).filter(Boolean) };
    });
    let pagina = primera;
    let numero = 0;
    const generadas = [];
    const ponerTexto = (nodo, texto, subrayados) => {
      nodo.replaceChildren();
      let resto = texto;
      while (resto) {
        let indice = -1;
        let etiqueta = '';
        for (const candidato of subrayados) {
          const posicion = resto.indexOf(candidato);
          if (posicion >= 0 && (indice < 0 || posicion < indice)) { indice = posicion; etiqueta = candidato; }
        }
        if (indice < 0) { nodo.appendChild(nodo.ownerDocument.createTextNode(resto)); break; }
        nodo.appendChild(nodo.ownerDocument.createTextNode(resto.slice(0, indice)));
        const subrayado = nodo.ownerDocument.createElement('u');
        subrayado.textContent = etiqueta;
        nodo.appendChild(subrayado);
        resto = resto.slice(indice + etiqueta.length);
      }
    };
    const cabe = (area, contenido, alto) => contenido.getBoundingClientRect().bottom - area.getBoundingClientRect().top <= alto + 0.5;
    do {
      numero += 1;
      if (numero > 500) throw new Error('El parte supera 500 páginas. Revisa el formato antes de imprimir.');
      if (numero > 1) {
        pagina = base.cloneNode(true);
        generadas.at(-1).after(pagina);
      }
      pagina.dataset.partePaginada = '1';
      generadas.push(pagina);
      const cajas = Array.from(pagina.querySelectorAll(selectores));
      for (let indice = 0; indice < cajas.length; indice += 1) {
        const area = cajas[indice];
        const estado = estados[indice];
        area.style.overflow = 'hidden';
        if (medidas[indice].ancho < 1 || medidas[indice].alto < 1) throw new Error('El área de trabajos del formato no tiene espacio. Revisa sus dimensiones.');
        if (estado.tipo === 'tabla') {
          const tabla = area.querySelector('table');
          tabla.style.height = 'auto';
          tabla.style.tableLayout = 'fixed';
          tabla.style.fontSize = area.dataset.parteFuente + 'pt';
          tabla.querySelectorAll('td > div').forEach(nodo => { nodo.style.fontSize = 'inherit'; });
          tabla.querySelectorAll('th, td').forEach(celda => {
            celda.style.whiteSpace = 'pre-wrap';
            celda.style.overflowWrap = 'anywhere';
            celda.style.height = 'auto';
          });
          const cuerpo = tabla.querySelector('tbody');
          if (!cuerpo) continue;
          cuerpo.replaceChildren();
          while (estado.filas.length) {
            const fila = estado.filas[0].cloneNode(true);
            cuerpo.appendChild(fila);
            if (cabe(area, tabla, medidas[indice].alto)) { estado.filas.shift(); continue; }
            fila.remove();
            if (cuerpo.children.length) break;
            cuerpo.appendChild(fila);
            const celdas = Array.from(fila.cells);
            const textos = celdas.map(celda => celda.textContent ?? '');
            let minimo = 0;
            let maximo = Math.max(...textos.map(texto => texto.length));
            while (minimo < maximo) {
              const corte = Math.ceil((minimo + maximo) / 2);
              celdas.forEach((celda, posicion) => { celda.textContent = textos[posicion].slice(0, corte); });
              if (cabe(area, tabla, medidas[indice].alto)) minimo = corte;
              else maximo = corte - 1;
            }
            if (!minimo) throw new Error('No cabe una línea de detalle en el formato. Amplía el área de trabajos.');
            celdas.forEach((celda, posicion) => { celda.textContent = textos[posicion].slice(0, minimo); });
            const restante = estado.filas.shift();
            Array.from(restante.cells).forEach((celda, posicion) => { celda.textContent = textos[posicion].slice(minimo); });
            if (Array.from(restante.cells).some(celda => celda.textContent)) estado.filas.unshift(restante);
            break;
          }
        } else {
          let nodo = area.querySelector('[data-parte-texto]');
          if (!nodo) {
            nodo = area.ownerDocument.createElement('div');
            nodo.dataset.parteTexto = '1';
            while (area.firstChild) nodo.appendChild(area.firstChild);
            area.appendChild(nodo);
          }
          area.style.display = 'block';
          let padre = nodo;
          while (padre && padre !== area) {
            padre.style.height = 'auto';
            padre.style.overflow = 'visible';
            padre.style.flex = 'none';
            padre = padre.parentElement;
          }
          nodo.style.fontSize = area.dataset.parteFuente + 'pt';
          nodo.style.whiteSpace = 'pre-wrap';
          nodo.style.overflowWrap = 'anywhere';
          ponerTexto(nodo, estado.pendiente, estado.subrayados);
          if (cabe(area, nodo, medidas[indice].alto)) { estado.pendiente = ''; continue; }
          let minimo = 0;
          let maximo = estado.pendiente.length;
          while (minimo < maximo) {
            const corte = Math.ceil((minimo + maximo) / 2);
            ponerTexto(nodo, estado.pendiente.slice(0, corte), estado.subrayados);
            if (cabe(area, nodo, medidas[indice].alto)) minimo = corte;
            else maximo = corte - 1;
          }
          if (!minimo) throw new Error('No cabe una línea de texto en el formato. Amplía el área de trabajos.');
          const ultimoSalto = estado.pendiente.lastIndexOf('\n', minimo - 1);
          const ultimoEspacio = estado.pendiente.lastIndexOf(' ', minimo - 1);
          const separador = Math.max(ultimoSalto, ultimoEspacio);
          const corte = separador >= minimo / 2 ? separador + 1 : minimo;
          ponerTexto(nodo, estado.pendiente.slice(0, corte), estado.subrayados);
          estado.pendiente = estado.pendiente.slice(corte);
        }
      }
    } while (estados.some(estado => estado.tipo === 'tabla' ? estado.filas.length : estado.pendiente.length));
    generadas.forEach((hoja, indice) => {
      hoja.style.breakAfter = 'page';
      hoja.style.pageBreakAfter = 'always';
      const pie = hoja.ownerDocument.createElement('div');
      pie.dataset.partePaginacion = '1';
      pie.textContent = `Página ${indice + 1} de ${generadas.length}`;
      pie.style.cssText = 'position:absolute;bottom:3mm;right:8mm;font:8pt Arial;color:#444;background:white;';
      hoja.appendChild(pie);
    });
  }
  const ultima = contenedor.querySelector('[data-parte-pagina="1"]:last-child');
  if (ultima) { ultima.style.breakAfter = 'auto'; ultima.style.pageBreakAfter = 'auto'; }
}
