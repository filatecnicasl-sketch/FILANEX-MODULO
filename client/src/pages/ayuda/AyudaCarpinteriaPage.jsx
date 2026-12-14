import { Link } from "react-router-dom";
import CabeceraPagina from "../../components/CabeceraPagina.jsx";
import { Seccion, Paso, Nota, K } from "./comun.jsx";

export default function AyudaCarpinteriaPage() {
  return (
    <>
      <CabeceraPagina titulo="Ayuda · Carpintería" />
      <div className="max-w-4xl space-y-4">
        <Link className="btn-secondary inline-block" to="/carpinteria">Ir a Trabajos</Link>
        <Seccion titulo="Panel de carpintería">
          <p>En <K>Carpintería → Trabajos</K> puedes ver cuántos trabajos sin archivar hay en cada fase. Pulsa una cifra para filtrar el listado por ese estado sin quitar la búsqueda ni el rango de fechas.</p>
          <p>En <K>Trabajos atrasados</K> y <K>Próximas fechas previstas</K> se muestran los trabajos no terminados que tienen fecha prevista. Pulsa uno para abrir su ficha.</p>
        </Seccion>
        <Seccion titulo="1. Crear y encontrar un trabajo">
          <Paso n={1}>En <K>Carpintería → Trabajos</K>, pulsa <K>Nuevo trabajo</K>. Selecciona el cliente por nombre, NIF o número de ficha y escribe un título reconocible.</Paso>
          <Paso n={2}>Añade la descripción, la dirección de montaje y, si las sabes, las fechas prevista y de montaje. Pulsa <K>Guardar trabajo</K>.</Paso>
          <Paso n={3}>Para volver a abrirlo, busca por nombre del trabajo, cliente o número de cliente. Puedes filtrar por estado y fecha prevista.</Paso>
        </Seccion>
        <Seccion titulo="2. Tomar medidas y preparar el presupuesto">
          <p>En <K>Medidas y piezas</K>, añade una fila por pieza o zona. Indica ancho, alto, fondo, unidad, cantidad y observaciones. Por ejemplo: dos baldas de 800 × 300 mm con el frontal canteado.</p>
          <p>En <K>Materiales y herrajes</K>, puedes elegir un artículo existente y anotar cantidades y costes previstos sin IVA. Marca <K>Pendiente de pedir</K> para identificar lo que falta. En <K>Mano de obra y otros costes</K>, estima las horas, el montaje o el transporte.</p>
          <Paso n={1}>Guarda el trabajo. En <K>Presupuesto, ventas y compras</K>, escribe una descripción, el importe sin IVA y el tipo de IVA, y pulsa <K>Crear presupuesto</K>. Si ya existe uno del mismo cliente que aún se puede vincular, elígelo y pulsa <K>Vincular presupuesto</K>.</Paso>
          <Paso n={2}>Desde <K>Ver presupuesto</K> puedes abrir el documento para revisar o detallar sus líneas. Cuando el cliente lo confirme, usa <K>Marcar presupuesto como aceptado</K>.</Paso>
          <Nota titulo="El presupuesto y el trabajo tienen estados distintos">Usa <K>Aceptar trabajo</K> para registrar la aceptación en la ficha. El precio de venta se fija en el presupuesto: no se calcula automáticamente a partir de los costes.</Nota>
        </Seccion>
        <Seccion titulo="3. Fabricar, imprimir y montar">
          <p>Actualiza el estado a <b>En fabricación</b>, <b>Pendiente de montaje</b> o <b>Terminado</b> según el avance. Anota instrucciones de fabricación y montaje por separado.</p>
          <p>Guarda los cambios y pulsa <K>Imprimir hoja</K>. Revisa las páginas en la vista de impresión; puedes imprimirlas o elegir la opción de guardar como PDF del navegador.</p>
          <p>En <K>Fotos y documentos</K> puedes adjuntar planos en PDF o fotos en JPEG, PNG o WebP, de hasta 10 MB por archivo. La ficha debe estar guardada antes de adjuntar.</p>
        </Seccion>
        <Seccion titulo="4. Vincular compras y revisar los costes">
          <p>En <K>Compras relacionadas</K>, selecciona un pedido, albarán o factura de compra existente y pulsa <K>Vincular</K>. Vincular solo deja constancia de la relación: no crea pedidos ni mueve existencias.</p>
          <p>En una factura de compra validada puedes marcar <K>Incluir base sin IVA en coste real</K>. Registra los costes reales en la ficha sin duplicar lo que ya entra por facturas. Si aparece un aviso de posible duplicidad o falta de datos, revísalo antes de dar el resultado por válido.</p>
          <p>Marca <K>He introducido todos los costes reales del trabajo</K> solo cuando estén completos. Dejar un importe en blanco significa que no se conoce; usa cero únicamente cuando el coste sea realmente cero. El resultado que muestra la ficha se calcula sobre la <b>venta presupuestada sin IVA</b>, no sobre el dinero cobrado.</p>
        </Seccion>
        <Seccion titulo="5. Facturar y comprobar los cobros">
          <Paso n={1}>Abre <K>Ver presupuesto</K> y conviértelo en factura, o genera el albarán si necesitas documentar la entrega. Si ya se generó un albarán, factúralo desde <b>Albaranes</b> para no duplicar el circuito.</Paso>
          <Paso n={2}>Valida la factura en <b>Ventas</b> y registra el importe recibido desde la factura o <b>Tesorería → Cobros</b>. Si se pierde la conexión después de confirmar, comprueba qué se guardó antes de volver a registrar el cobro.</Paso>
          <Paso n={3}>Vuelve al trabajo: en <K>Albaranes, facturas y cobros</K> puedes ver los documentos vinculados, los vencimientos, lo cobrado y el saldo disponible. Si la ficha te remite a Tesorería, consulta allí el saldo.</Paso>
        </Seccion>
        <Seccion titulo="6. Mantener el histórico">
          <p>Usa <K>Archivar</K> para retirar un trabajo de la lista habitual sin perder sus datos ni documentos. Marca <K>Ver archivados</K> para consultarlo en modo lectura.</p>
          <Nota titulo="Si hay cambios simultáneos o una operación queda sin confirmar">Guarda con frecuencia. Si la ficha cambió en otra sesión, vuelve a abrirla para revisar qué quedó guardado. Si el aviso indica que una operación necesita revisión, no la repitas sin comprobar los documentos vinculados.</Nota>
        </Seccion>
      </div>
    </>
  );
}
