import CabeceraPagina from "../../components/CabeceraPagina.jsx";
import { Seccion, Paso, Nota, K } from "./comun.jsx";

export default function AyudaGeneralPage() {
  return (
    <>
      <CabeceraPagina
        titulo="Ayuda general"
        descripcion="Conceptos básicos de FILANEX: navegación, facturación, ajustes, artículos, agenda, informes y VeriFactu."
      />
      <div className="space-y-4 max-w-4xl">
        <Seccion titulo="Cómo se organiza el programa">
          <Paso n={1}>
            El menú lateral agrupa el programa en bloques: <b>Tesorería, Artículos, Agenda, Compras, Ventas, Informes, Sistema y Ajustes</b>. Si tienes activos módulos adicionales (Taller, Servicio Técnico, Telefonía, Asesoría, TPV) aparecen también en el menú.
          </Paso>
          <Paso n={2}>
            La barra superior muestra el bloque activo, avisos, el nombre del usuario y un acceso a tu perfil.
          </Paso>
          <Nota titulo="Pantalla de inicio">
            En <K>Ajustes → Preferencias</K> eliges en qué pantalla arranca el programa al hacer login.
          </Nota>
        </Seccion>

        <Seccion titulo="Primeros pasos">
          <Paso n={1}>
            Revisa los datos de la empresa en <K>Ajustes → Configuración</K>: nombre, NIF, dirección, teléfono y logo. Estos datos salen en documentos impresos, emails y tickets.
          </Paso>
          <Paso n={2}>
            Configura las <K>Series</K> de facturación en <K>Ajustes → Series</K>. Los próximos números de presupuestos, albaranes y facturas se consultan del contador real: son automáticos y no se editan a mano. En facturas se muestra el ejercicio actual; una factura con fecha de otro ejercicio usa su propia numeración. Consultar no reserva el número y, si se emiten documentos en otra pestaña, hay que volver a entrar para actualizarlo.
          </Paso>
          <Paso n={3}>
            Sube el certificado digital en <K>Ajustes → Certificado</K> para enviar facturas a Hacienda (VeriFactu).
          </Paso>
          <Paso n={4}>
            Da de alta usuarios en <K>Ajustes → Usuarios</K> y activa los módulos que uses en <K>Ajustes → Módulos</K>.
          </Paso>
        </Seccion>

        <Seccion titulo="Facturación (Ventas)">
          <Paso n={1}>
            En <K>Ventas → Clientes</K> das de alta clientes con sus datos fiscales. En <K>Ventas → Presupuestos</K> creas ofertas; si se aceptan, se convierten en albarán o factura sin volver a teclear. El buscador de Clientes encuentra también al cliente por la <b>matrícula</b> de cualquiera de sus vehículos (da igual si se escribe con espacios o guiones).
          </Paso>
          <Paso n={2}>
            <K>Ventas → Albaranes</K> registra entregas pendientes de facturar. <K>Ventas → Facturas</K> emite documentos VeriFactu con serie, número y QR.
          </Paso>
          <Paso n={3}>
            Las devoluciones o anulaciones se hacen con rectificativas o registros de anulación, nunca borrando la factura original.
          </Paso>
          <Paso n={4}>
            <K>Ventas → Recurrencias</K> automatiza facturas periódicas (cuotas, mantenimientos, alquileres).
          </Paso>
        </Seccion>

        <Seccion titulo="Identidad de clientes, coincidencias y archivo">
          <Paso n={1}>Busca primero por número de ficha, NIF, teléfono o matrícula. En Ventas → Clientes, si escribes un número de ficha exacto, solo verás las fichas con ese código. Los selectores muestran el número para distinguir fichas con el mismo nombre. Un nombre o un teléfono compartido no demuestran que dos fichas sean la misma persona.</Paso>
          <Paso n={2}>Un NIF ya registrado impide crear otra ficha. Ante nombres coincidentes o parecidos con teléfono común, revisa las fichas propuestas: selecciona la correcta o justifica expresamente que se trata de otra persona. La justificación sola no permite repetir una identidad: hacen falta NIF válidos diferentes en ambas fichas o teléfonos contrastados, presentes en ambas y sin coincidencias. Si faltan esos datos, completa la ficha existente antes de continuar. Las excepciones también conservan una protección única ante altas simultáneas. No se fusiona nada automáticamente y el formulario permanece abierto si hay un conflicto.</Paso>
          <Paso n={3}>Para crear una ficha de cliente necesitas el nombre y un NIF válido o un teléfono de contacto. Las altas rápidas con teléfono pero sin NIF son provisionales; SIN NIF y PENDIENTE no son identificadores fiscales. Termina el alta con Crear y seleccionar antes de guardar el documento.</Paso>
          <Paso n={4}>Archivar no elimina la ficha ni sus vehículos o documentos. Usa Incluir archivados en Clientes o Vehículos para consultarlos; una ficha archivada no se ofrece como destino de operaciones nuevas. Si hay duplicados antiguos con actuaciones repartidas, solicita su revisión: no borres fichas ni documentos para reunirlos.</Paso>
        </Seccion>

        <Seccion titulo="Compras">
          <Paso n={1}>
            <K>Compras → Facturas</K> admite alta manual, por OCR (sube el PDF/foto y la IA lee proveedor, líneas e importes, incluida la divisa si no es en euros) o <b>«Del correo»</b>: conecta el buzón de email de la empresa y trae las facturas que llegan por ahí.
          </Paso>
          <Paso n={2}>
            Si una factura de compra ya existe (mismo proveedor y número), el programa avisa para no darla de alta duplicada.
          </Paso>
          <Paso n={3}>
            <K>Compras → Gastos</K> registra tickets y recibos sueltos. Si el NIF leído identifica una sola ficha de proveedor, se vincula el gasto y se muestra el nombre registrado. El nombre del ticket se conserva en la revisión. Sin una coincidencia única, revisa el NIF: no se vincula por nombre.
          </Paso>
        </Seccion>

        <Seccion titulo="Carpintería: trabajos a medida">
          <Paso n={1}>En <K>Carpintería → Trabajos</K>, crea un trabajo y selecciona su cliente. Registra la descripción, la dirección, las fechas y el estado. Cambiar el estado no envía avisos al cliente.</Paso>
          <Paso n={2}>Añade las piezas con sus medidas, unidad y cantidad. Registra materiales y herrajes, y marca lo pendiente de pedir. Añadir materiales a la ficha no modifica el stock ni crea pedidos.</Paso>
          <Paso n={3}>Introduce cantidades y costes unitarios previstos y reales, sin IVA, para materiales, mano de obra y otros costes. Los totales muestran solo los costes conocidos y avisan de las líneas incompletas; confirma que están completos únicamente cuando hayas introducido todos.</Paso>
          <Paso n={4}>Guarda antes de adjuntar fotos o PDF y antes de imprimir la hoja de fabricación y montaje. Si un trabajo ya no está activo, archívalo para conservar sus datos y documentos; puedes consultarlo marcando <K>Ver archivados</K>.</Paso>
          <Nota titulo="Si falla la conexión">Conserva la ficha abierta. Si se interrumpió una creación, comprueba primero si el trabajo ya se guardó antes de repetirla.</Nota>
        </Seccion>

        <Seccion titulo="Artículos">
          <Paso n={1}>
            En <K>Artículos</K> das de alta lo que vendes o compras: descripción, código, precio, IVA, familia y stock.
          </Paso>
          <Paso n={2}>
            Puedes asignar foto y usar familias para agrupar artículos en el TPV.
          </Paso>
          <Paso n={3}>
            El botón <K>Inventario</K> permite ajustar el stock de cada artículo y ver el valor total del almacén.
          </Paso>
          <Nota titulo="Stock">
            El stock baja al cobrar un ticket del TPV o al crear un albarán/factura de venta. Sube al validar compras o hacer devoluciones. Presupuestos y pedidos no mueven stock.
          </Nota>
        </Seccion>

        <Seccion titulo="Agenda">
          <Paso n={1}>
            La <K>Agenda</K> es el calendario general de la empresa: eventos, tareas y avisos.
          </Paso>
          <Paso n={2}>
            Puedes crear eventos manuales o vinculados a documentos (presupuestos a revisar, vencimientos, mantenimientos).
          </Paso>
          <Paso n={3}>
            Desde la agenda puedes ver el día, la semana o el mes y filtrar por usuario.
          </Paso>
        </Seccion>

        <Seccion titulo="Informes">
          <Paso n={1}>
            <K>Informes → Vencimientos</K> lista facturas y documentos próximos a vencer o ya vencidos.
          </Paso>
          <Paso n={2}>
            <K>Informes → Ingresos/Gastos</K> muestra el resumen de la actividad por periodos, métodos de pago y series.
          </Paso>
          <Paso n={3}>
            <K>Informes → Informes</K> permite exportar listados y cuadros de mando para revisar la marcha del negocio.
          </Paso>
          <Paso n={4}>
            <K>Informes → Ventas</K> e <K>Informes → Compras</K>, pestaña «Documentos», muestran también el NIF/CIF del cliente o proveedor de cada factura.
          </Paso>
          <Paso n={5}>
            <K>Informes → Tesorería</K> es el informe de conciliaciones: lista cada movimiento del extracto bancario, con qué factura(s) quedó enlazado y permite filtrar solo lo pendiente de conciliar.
          </Paso>
          <Paso n={6}>
            <K>Informes → Modelo 347</K> lista, año por año, los clientes y proveedores con los que has
            hecho operaciones por más de 3.005,06 € (base imponible sin IVA), con desglose trimestral,
            exportación a CSV e impresión. Marcando la casilla también se ven los que no llegan al
            umbral, por si quieres revisar los que se quedan cerca.
          </Paso>
        </Seccion>

        <Seccion titulo="Extractos bancarios y conciliación">
          <Paso n={1}>
            En <K>Tesorería → Extractos</K> se sube el extracto del banco (Excel o CSV). El programa intenta conciliar cada movimiento con sus facturas de forma automática, cruzando importe y el nombre del proveedor/cliente que aparece en el concepto.
          </Paso>
          <Paso n={2}>
            Un mismo cargo puede quedar enlazado a varias facturas a la vez (por ejemplo, dos facturas del mismo proveedor cobradas juntas en un solo recibo).
          </Paso>
          <Paso n={3}>
            Lo que no concilia solo se revisa a mano: al abrir el apunte aparece un buscador con las facturas más probables de ese tercero para elegir la correcta.
          </Paso>
        </Seccion>

        <Seccion titulo="Ajustes">
          <Paso n={1}>
            <K>Ajustes → Configuración</K>: datos de la empresa, logo, dirección y parámetros generales.
          </Paso>
          <Paso n={2}>
            <K>Ajustes → Series</K>: numeración de documentos (presupuesto, albarán, factura, rectificativa...).
          </Paso>
          <Paso n={3}>
            <K>Ajustes → Formatos</K>: editor visual para personalizar el diseño de documentos impresos y PDFs.
          </Paso>
          <Paso n={4}>
            <K>Ajustes → Certificado</K>: certificado digital para VeriFactu y firma de documentos.
          </Paso>
          <Paso n={5}>
            <K>Ajustes → Usuarios</K> y <K>Ajustes → Módulos</K>: creación de usuarios y activación de módulos (Solo si tienes permisos de administrador).
          </Paso>
        </Seccion>

        <Seccion titulo="Búsquedas y listados">
          <Paso n={1}>
            Casi todas las pantallas tienen una caja de búsqueda que filtra en tiempo real por cualquier dato visible: nombre, NIF, número de documento, importe, matrícula, teléfono...
          </Paso>
          <Paso n={2}>
            Puedes escribir varias palabras y no importan las mayúsculas ni las tildes.
          </Paso>
          <Paso n={3}>
            Muchos listados permiten ordenar pulsando en las cabeceras de columna.
          </Paso>
        </Seccion>

        <Seccion titulo="Impresión y formatos">
          <Paso n={1}>
            Los documentos se imprimen desde el icono de impresora de cada fila o desde su ficha.
          </Paso>
          <Paso n={2}>
            En <K>Ajustes → Formatos</K> puedes personalizar el diseño de documentos con el editor visual: logotipo, colores, textos fijos, campos y firma. Cada empresa tiene sus propios formatos. La barra de estado indica si se está guardando o hay un error: una copia local no significa que el formato esté publicado. Si hay un fallo, no cierres la pantalla; reintenta o exporta el formato. Si otra sesión lo modificó, recarga antes de continuar para no sobrescribir sus cambios.
          </Paso>
          <Paso n={3}>
            También puedes descargar la factura en XML (VeriFactu) o PDF para enviarla por email o WhatsApp.
          </Paso>
        </Seccion>

        <Seccion titulo="VeriFactu y Hacienda">
          <Paso n={1}>
            FILANEX está preparado para VeriFactu: cada factura genera un registro que se envía a la AEAT.
          </Paso>
          <Paso n={2}>
            El envío se hace en segundo plano para no bloquear la pantalla. Si falla, el sistema lo reintenta automáticamente.
          </Paso>
          <Paso n={3}>
            En <K>Ajustes → Notificaciones</K> verás si hay errores de envío o documentos por revisar.
          </Paso>
        </Seccion>

        <Seccion titulo="Propuestas e incidencias con adjuntos">
          <Paso n={1}>
            En <K>Ayuda → Novedades → Propuestas</K>, explica qué estabas haciendo, qué esperabas y qué ocurrió. Indica el número de orden o la matrícula cuando corresponda.
          </Paso>
          <Paso n={2}>
            Puedes <b>pegar una captura directamente con Ctrl+V</b> en el cuadro de texto, sin guardarla antes. También puedes usar <K>Adjuntar imágenes o PDF</K>: hasta 4 archivos de 10 MB cada uno, en PNG, JPG, WEBP, GIF o PDF.
          </Paso>
          <Paso n={3}>
            Revisa los adjuntos antes de enviar. Las imágenes se muestran en miniatura y los PDF como documentos. Tras el envío, puedes volver a abrir los adjuntos desde la propuesta. Si falla el envío, el texto y los archivos permanecen en la pantalla para reintentarlo; no cierres ni recargues esa pantalla.
          </Paso>
        </Seccion>

        <Seccion titulo="Seguridad y sesiones">
          <Paso n={1}>
            Cada pestaña del navegador tiene su propia sesión. Puedes tener una pestaña con un usuario administrador y otra con un usuario normal sin que se mezclen.
          </Paso>
          <Paso n={2}>
            Si marcas <b>"Mantener sesión iniciada"</b> al entrar, la sesión se recuerda en ese dispositivo.
          </Paso>
          <Paso n={3}>
            Si se inicia sesión con tu usuario en otro dispositivo, esta sesión se cierra automáticamente.
          </Paso>
          <Paso n={4}>
            No compartas tu contraseña. Los administradores pueden crear usuarios adicionales desde <K>Ajustes → Usuarios</K>.
          </Paso>
        </Seccion>

        <Seccion titulo="Trabajo offline (PWA)">
          <Paso n={1}>
            FILANEX es una aplicación web progresiva: se puede instalar en el móvil o tablet y funciona aunque haya cortes de red.
          </Paso>
          <Paso n={2}>
            Las operaciones que hagas sin conexión se encolan y se envían automáticamente cuando vuelva la red.
          </Paso>
        </Seccion>
      </div>
    </>
  );
}
