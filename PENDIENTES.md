# Pendientes de FILANEX

Lista de cosas acordadas que aún no están hechas, para retomarlas.

## Montiel — propuestas de recepción y órdenes por siniestro (11/12/2026)

- [ ] Pendiente la confirmación de Raquel para cerrar las dos propuestas. Las correcciones se publicaron para todos los clientes en `B8-Z90h7`, sin los casilleros de permisos generales. Se verificaron el artefacto público, `/api/version`, `/api/health` y la protección de los endpoints, sin escrituras de prueba en producción. Reversión a `BcYI5OVi`: `/root/reversion-filanex-BcYI5OVi-20261211.tgz`. Las dos respuestas de Soporte FILANEX quedaron registradas en el buzón de Montiel con estado pendiente el 11/12/2026.
- [ ] Revisar por separado la regresión de matrículas del listado de clientes, que falla igual en la base anterior y en la candidata después de superar guardado, reapertura e historial.

## Permisos por usuario — en demo, pendiente de producción (10/12/2026)

- [ ] Casilleros de permisos instalados SOLO en la demo separada (`https://app.filanex.es:40926`, build `ndaL_MQP`, construida sobre producción `BcYI5OVi` más únicamente los cambios de permisos; reversión en `/root/reversion-demo-permisos-20261210-113910.tgz`). Verificado en la demo: 17 comprobaciones de API, vista en navegador del operario solo-Taller, administrador sin restricciones, integraciones cerradas. Falta: que Francis lo revise, la regresión de Taller sobre la candidata (el test de la base ya falla igual con el código publicado, hay que aclararlo antes), y su autorización expresa para producción. Las cuentas de prueba de la demo se pueden borrar al terminar.

## Carpintería — módulo en desarrollo

En la candidata integrada sobre la versión publicada pasaron 17 pruebas locales, la compilación, la impresión de Carpintería con 90 piezas, y la interfaz de Carpintería en navegador con API simulada. Una prueba HTTP con tres bases temporales comprobó que los clientes vinculados a trabajos están protegidos, que local y demototal conservan el archivo y la validación fiscal y que una empresa ajena mantiene el comportamiento publicado. La regresión de Taller de esta candidata se detuvo al comprobar la protección de archivos en un tenant ajeno; la candidata conserva exactamente las rutas de Taller publicadas. La prueba de impresión de Taller no pudo ejecutarse porque espera un paginador que existe en el árbol de desarrollo, pero no en la versión publicada sobre la que se construyó la candidata. Ninguno de los dos ensayos debe darse por aprobado para esta candidata. Falta resolver los bloqueos y comprobar la demo accesible antes de instalar o publicar.

- [ ] Terminar y comprobar Carpintería antes de instalarlo en DemoTotal. En local existen fichas, medidas, materiales, costes, archivos, hoja de fabricación, ayuda y vínculos iniciales a presupuestos, ventas, cobros y compras. Se ha probado con navegador real y base temporal crear un trabajo, registrar medidas, crear y aceptar presupuesto, vincular una factura de compra, contabilizarla y reabrir; también se advierte y no se suman costes manuales y compras cuando podrían estar duplicados. La creación de presupuesto desde el trabajo conserva una reserva no caducable; 8 solicitudes simultáneas generan uno solo y un fallo simulado al enlazar conserva el documento y bloquea edición y reintento. En facturación se han probado con bases temporales la emisión y rectificación simultáneas, fallos después de crear un registro o una rectificativa, fallos al mover stock, conservación de reservas y bloqueo de reintentos; la cola mantiene la serialización hasta terminar el proceso aunque el cliente se desconecte. El registro de cobros admite una clave X-Idem-Key conservada de forma atómica con la factura; la pantalla de Cobros la conserva para reintentos mientras permanece abierta y bloquea cambios de importe o de factura si no se confirmó la operación. En navegador real, con API y base temporales, se creó un trabajo y un presupuesto, se abrió desde la ficha, se convirtió y emitió la factura desde las pantallas del programa y se registró el cobro: se simuló la pérdida de respuesta después de guardar y el reintento con la misma clave dejó un solo cobro; también se impidió reintentar con importe cambiado. En la candidata integrada, la clave se conserva en sessionStorage y la prueba de navegador confirmó que el reintento tras recarga no duplica el cobro; aún no sobrevive al cierre de la pestaña y la pantalla de autofacturas no la envía. El middleware general se omite en la ruta de cobro, que verifica su propia clave y huella: pruebas con el middleware incluido confirman rechazo al cambiar el importe y ausencia de duplicados tras borrar y reintentar. Los cobros nuevos de esa ruta tienen identificador persistido y se probó su borrado; los históricos y los procedentes de otros circuitos pueden carecer de identificador y requieren revisión. Se han recuperado en el candidato local el alcance por tenant de la validación fiscal y el IBAN por empresa para impresión/PDF; se han probado los datos y el aislamiento entre dos bases temporales, pero no se ha contrastado aún el PDF renderizado. También se probó en navegador la visualización de la factura cobrada y su rectificativa: al quedar rectificada la factura, la ficha muestra ambas y remite el pendiente a Tesorería en lugar de calcular un saldo engañoso; falta contrastar devoluciones y saldo en rectificaciones con cobros previos. Falta integrar y verificar todas las demás protecciones publicadas, definir y probar la recuperación segura de reservas y de movimientos de stock parciales y comprobar la impresión física. Los enlaces de compras llevan al listado, no al documento concreto. El coste con entradas manuales y compras contabilizadas queda bloqueado por precaución aunque fueran distintos: falta resolver esa limitación sin contar dos veces. El 05/12/2026 se repitieron las pruebas locales: 18 correctas y una omitida en la batería (la omitida se ejecutó después de forma independiente y pasó); impresión de taller en navegador/servidor/PDF y compilación correctas, lint sin errores. La regresión de taller se volvió a ejecutar el 06/12 y pasó tras actualizar su expectativa: la política acordada impide archivar un cliente con documentos o historial vinculado, en vez de archivarlo como esperaba la prueba anterior. El ensayo verifica que cliente e historial permanecen intactos y que un cliente sin vínculos se archiva; continúa pendiente contrastar el alcance de esa protección por tenant con la versión publicada antes de desplegar. Lint sin errores (49 avisos previos) y compilación correcta. La candidata anterior de facturación usa la base demototal de la aplicación compartida, permite emisión y toma la conexión de producción: no es apta sin adaptar. Faltan aislamiento comprobado de versión, base y archivos, bloqueo de envíos y tareas externas, pruebas en la demo accesible y ejemplos. Instalación en DemoTotal autorizada únicamente después de garantizar el aislamiento. El 05/12/2026 Francis autorizó también publicar Carpintería en el programa de los clientes; antes hay que completar las comprobaciones obligatorias, verificar la demo y sus límites y preservar las protecciones ya publicadas. Todavía no se ha publicado ni se han enviado comunicaciones a clientes.

## Montiel — depuración de fichas y matrículas (06/12/2026)

- **Publicado el 08/12:** impresión de «Trabajos a realizar» con una sola opción, sin acceso separado a PDF desde ese menú. La candidata de producción `BfWqgrvY` pasó con el formato de Demo Montiel: 60 trabajos completos, 120 marcas visibles y en orden, 7 páginas y ninguna petición de PDF. Producción verificada con la nueva versión y respaldo. El 09/12 se acordó no investigar la orden antigua; solo se revisará si Montiel comunica una incidencia nueva.
- **Publicado el 09/12:** búsqueda conjunta de citas y peritajes por nombre o matrícula, habilitada para Montiel. La base de compilación reprodujo el JavaScript servido `BKebrPiV`; la candidata `CamfgWZb` pasó diez comprobaciones en navegador contra la API aislada de Demo Montiel, incluida la reapertura con el tipo original, más la impresión de 60 trabajos. Lint sin errores y compilación correcta. Las pruebas generales de Taller reprodujeron dos fallos idénticos en la base y la candidata (campo `matriculas` en clientes y render de un formato sintético de 75 trabajos). La agenda mantiene el límite previo de la API. Producción verificada por versión pública, HTML, hash del artefacto, salud y ruta protegida; sin escrituras de negocio. Respaldo `filanex-montiel-agenda-1796800000011`. Pendiente comprobación de Raquel; no se ha enviado comunicación.
- **Publicado el 09/12:** restaurado «Usar contacto» al crear una cita por matrícula (estaba en `DXNIw9La`, pero las publicaciones posteriores lo habían dejado fuera por partir de fuentes desfasadas). Producción `BKebrPiV`; la impresión sigue con 60 trabajos, 120 marcas y 7 páginas; respaldo `/opt/filanex-montiel-contacto-1796800000003`. Pendiente: comprobarlo en pantalla con Raquel.
- **Publicado el 08/12 para Montiel:** bloqueo de borrado y archivo de fichas con citas, órdenes, facturas o adjuntos. Una ficha sin vínculos puede archivarse y recuperarse. Prueba contra cuatro bases temporales, que incluyó bloqueo del borrado directo y aislamiento por tenant. Producción verificada con `Dp6xytpz`.
- **Publicado el 08/12:** corrección del cambio de vehículo y del vaciado de campos al editar la orden. La candidata pasó en navegador y API con base temporal: guardar y reabrir, historial nuevo y anterior correctos, titulares intactos y bloqueo del traslado con factura. Producción verificada con `DSxtXWXj`. No se cambiaron fichas reales ni se respondió a Raquel. Siguen fuera del despliegue las fusiones, los nuevos índices de identidad y los cambios de agenda sin verificación integrada.

- [ ] **Protección del historial, agenda e impresión de Montiel:** el 07/12 se preparó una candidata separada en `scripts-tmp/montiel-historial-candidato` sobre producción `DXNIw9La`, reproducida antes de aplicar cambios. Candidata `B1ZljJXO`: se verificaron en cuatro bases temporales el bloqueo de ficha con cita, orden, factura o adjunto, el bloqueo directo en el modelo, el archivo/restauración sin vínculos y la separación por tenant. En Demo Montiel (`EM62WDXn`, backend `1d96b177b050`) quedó instalado el bloqueo; prueba autenticada con cita sintética: 409 y registros intactos; ficha sin historial archivada y datos de prueba retirados. Respaldo `historial-clientes-1796642222588`. La búsqueda conjunta por nombre y matrícula se comprobó en navegador de la candidata con datos simulados; la impresión pasó con 75 trabajos y 42 líneas en navegador y PDF, sin recortes, incluyendo formatos antiguos y un parte corto. Compilación correcta y lint de los cinco archivos de interfaz sin errores (dos avisos). La regresión general de Taller pasó sobre el árbol local, no sobre toda la candidata. La protección del historial, la impresión y la búsqueda conjunta de agenda ya se publicaron; quedan registradas arriba. No reabrir la orden antigua sin aviso nuevo.

  - **Revalidación de la candidata:** compilación `B1ZljJXO` reproducida; historial de clientes comprobado en cuatro bases temporales; 12 comprobaciones sintéticas de impresión aprobadas. Corregidos el nombre de cliente al dar de alta un vehículo y el guardado que ignoraba el cambio de vehículo en la orden. El 08/12 pasó la prueba focalizada en navegador y API con base temporal: guardar, reabrir, comprobar ambos historiales, titulares intactos, nota interna y rechazo del cambio con factura vinculada. La regresión integrada se detiene después en el campo `matriculas` ausente en el listado de clientes. El 08/12 se recuperó el acceso SSH y se verificó el aislamiento de la demo (servicio, rutas de escritura, MongoDB y bases separados; integraciones bloqueadas). Se instaló exclusivamente en Demo Montiel `EM62WDXn` el parche del backend que restringe el cambio de vehículo (revisión `dec76cff4242`; respaldo `cambio-vehiculo-PDVLfnTP`). La demo ya tomaba el titular de la ficha al crear un vehículo y sincronizaba ambos historiales. Prueba autenticada con datos sintéticos: cambio guardado y reabierto, nota vaciada, una única entrada en el nuevo historial y ninguna en el anterior, titulares intactos, 409 con factura vinculada o vehículo archivado y retirada de los registros sintéticos. Verificado también en el navegador de Demo Montiel: abrir, cambiar matrícula, vaciar nota, guardar y reabrir. La orden sintética generó un PDF válido con cada uno de los dos formatos de parte guardados en la demo. Vista de impresión de Demo Montiel comprobada desde la opción única «Trabajos a realizar», sin generar PDF: orden sintética reabierta con 60 trabajos, algunos largos; 120 marcas de inicio y fin visibles, en orden y sin duplicados, en 7 páginas. Registros de prueba retirados y producción en la misma versión. Buzón de producción consultado en solo lectura el 08/12: la reiteración de Raquel del 03/11 por renglones omitidos figura pendiente y no incluye número de orden ni adjuntos. El aviso anterior del 20/10 figura realizado, pero tampoco identifica la orden. No se retomará esa orden antigua; el ensayo aislado de índices se mantiene como tarea independiente. Producción conservó el build `DXNIw9La` y la huella de su ruta Taller; no se avisó a Raquel.

- **Refuerzo de identidad publicado solo para Montiel, separado del historial:** el alta en navegador de Demo Montiel rechaza nombre/teléfono sin NIF válido y muestra la ficha 486 sin duplicarla. El requisito de NIF válido se publicó el 25/11; el refuerzo de concurrencia no. Antes de esta publicación, ambos índices únicos estaban activos solo en demo. El 07/12, la lectura de producción no detectó fichas activas que compartieran NIF válido. El 09/12, con las rutas de la demo `EM62WDXn` y dos bases temporales en su Mongo aislado: 12 altas simultáneas del mismo NIF (normal y rápida), una ficha y 11 avisos 409; se comprobó también que ambos índices rechazan inserciones duplicadas directas. Dos homónimos con NIF distinto quedaron separados tras confirmar el aviso. Una ficha histórica archivada sin claves, con cita, orden y metadatos de un adjunto, conservó todos sus vínculos y no permitió volver a usar su NIF. Sin índices el alta se bloquea. Repetida con éxito la prueba en navegador de cita y peritaje sin DNI. No se desplegó nada; producción siguió en `CamfgWZb`. Contrastada en el Mongo aislado una copia temporal de 4.043 fichas de Montiel: 0 grupos con NIF válido compartido y 193 grupos por nombre, que no se fusionaron. Se crearon ambos índices sin modificar los campos de las fichas originales; se revirtió tanto una preparación parcial (100 fichas y un índice) como la completa, recuperando las huellas y el catálogo iniciales. Se reprodujo un 409 al editar notas de homónimos heredados; corregido conservando las claves si no cambia la identidad, y repetido con 200/200, notas guardadas y claves intactas. Pasaron la importación (1 alta, 1 duplicado, 2 filas bloqueadas), la reapertura, la concurrencia y el historial archivado. Corrección instalada solo en Demo Montiel `EM62WDXn`, backend `0677504d4028`, respaldo `edicion-homonimos-q6cNU0`. Verificados salud, versión y hash del frontend, API protegida y cita/peritaje sin DNI tras instalar. Antes del despliegue de este refuerzo, producción conservaba `CamfgWZb` sin el validador de identidad; su modelo y ruta diferían de la demo. Candidata de backend integrada sobre `CamfgWZb`: la compilación base reprodujo exactamente el artefacto público y se verificaron salud y huella antes/después. En bases temporales, 12 solicitudes de alta dieron una sola ficha; dos homónimos heredados se editaron sin recalcular claves y la otra empresa pudo dar de alta con teléfono sin que se crearan índices de identidad. Resuelto en la candidata aislada el bloqueo de Taller al facturar a una aseguradora sin ficha vinculada: se reutiliza solo una ficha activa por NIF normalizado o se crea una con las mismas protecciones de alta. Prueba por HTTP desde la orden finalizada: un borrador usó la ficha existente de NIF coincidente pese a un nombre distinto; dos órdenes simultáneas de una aseguradora nueva generaron dos borradores ligados a una sola ficha; una aseguradora sin NIF y con nombre coincidente devolvió 409 sin crear factura. No hubo emisión ni se tocó producción. Verificado con Chromium y con el artefacto exacto de producción sobre la API candidata aislada: el alta con nombre coincidente muestra el aviso, conserva los datos del formulario y no crea otra ficha. Volvieron a pasar en Demo Montiel la cita y el peritaje sin DNI. Las dos regresiones generales de Taller fallan igual en la base y en la candidata (campo `matriculas` e impresión del caso sintético de 75 trabajos); para comparar, se prepararon expresamente los índices en la base temporal de la candidata. No hay regresión nueva en esas dos pruebas, pero no se declaran aprobadas. El arreglo de aseguradoras se instaló sobre la base propia de Demo Montiel (`EM62WDXn`, ruta Taller `75843e2f4116`, identidad `99301900b850`, respaldo `aseguradoras-nif-1796776808162`). Pasaron los tres casos autenticados en la demo accesible: reutilización por NIF, dos borradores simultáneos en una sola ficha nueva y bloqueo sin NIF. Se retiraron las pruebas y se repitieron con éxito citas sin DNI, concurrencia, homónimos e importación. Salud, versión y artefacto público se mantuvieron en demo y producción. Tras ensayar juntas la activación y la reversión, publicado en producción el 09/12 con autorización expresa, limitado a `montiel`. Frontend `CamfgWZb` idéntico; backend verificado (`430268c43051`, `79ffc71fdff8`, `e689d4d258bb`). Respaldo `filanex-refuerzo-montiel-UoboMB`: 4.043 fichas, 3.723 con claves internas preparadas, dos índices únicos activos. Los campos originales se conservaron; no se fusionaron ni borraron fichas. Salud, versión, artefacto público y protección de API verificados sin altas de prueba en producción. No se contactó con Raquel.

- **Consolidaciones aplicadas y verificadas el 09/12:** `4053 → 4063` y `4143 → 486`. Se trasladó una cita por caso y se archivaron las fichas secundarias sin borrarlas. Se verificó que los registros vinculados preexistentes no cambiaron, incluida la OT-000066 y su vehículo. Reversión ensayada en base aislada en seis puntos de fallo antes de aplicar durante una pausa de escrituras. Respaldo `consolidacion-montiel-produccion-sY9Jir`. Relectura posterior correcta y producción sana, con versión y artefacto `CamfgWZb` sin cambios. No se notificó a Raquel.

- [ ] Revisar y aprobar los casos antes de corregir datos. Auditoría de producción en solo lectura y listado generado en `scripts-tmp/listado-revision-montiel-20261206.html`: 4.043 fichas, 154 parejas con indicio fuerte, 178 por revisar y 7 con conflicto de identidad; 137 fichas activas sin identificación fiscal informada ni teléfono reconocible según formato; 119 matrículas señaladas y 4 referencias directas a fichas inexistentes. No hay duplicados de matrícula normalizada entre las fichas de vehículos. Las coincidencias no acreditan identidad. Priorizar referencias rotas y casos de historial dividido; contrastar titular y matrícula con documentación. Ensayar en Demo Montiel antes de corregir casos concretos en producción con autorización. No se ha comunicado ni modificado ningún registro.

## Montiel — recuperar contactos al repetir una cita (02/12/2026)

- **Revalidado el 09/12 en Demo Montiel (`EM62WDXn`):** se guardó un peritaje sin DNI desde el navegador, se creó una cita normal con «Usar contacto» por la misma matrícula sin DNI, y se reabrieron ambos con su tipo, nombre y teléfono. No se creó ninguna ficha de cliente; se retiraron los datos temporales y producción conservó `CamfgWZb`. El refuerzo contra altas simultáneas sigue separado de la agenda.

- **Para la próxima respuesta a Raquel (solo con autorización):** explicar que las correcciones se preparan y comprueban primero en una demo separada, sin publicar en el programa de Montiel durante las pruebas. Distinguir las que siguen solo en demo de «Usar contacto» por matrícula, que sí se publicó el 06/12 después de verificarla, sin modificar sus datos.

- [ ] **PUBLICADO en producción el 06/12/2026 con autorización expresa de Francis; falta que Raquel lo compruebe (no se le ha respondido ni cerrado la propuesta).** Build `DXNIw9La` (anterior `BKUDvJZ1`); solo cambian `server/src/routes/taller.js` (ruta de lectura `/citas/contactos-previos`) y `CitaModal.jsx`. Antes se comprobó que el servidor y las 174 fuentes restantes coincidían con lo servido y que compilar sin cambios reproducía el build anterior. Prueba con el código de producción en navegador y base temporal: la nueva cita recupera nombre y teléfono sin ficha ni duplicado y otra empresa no ve contactos. Tras publicar: versión pública, bundle, ruta anónima 401, salud 200 y pm2 en línea, sin escrituras en datos; no se probó con sesión de Montiel. Respaldo y reversión en `/opt/backups/montiel-contacto-1796592018920`. Siguiente tema acordado: clientes repetidos y matrículas. Antecedentes: auditoría de producción en solo lectura: 5 citas creadas el miércoles 02/12, todas sin vínculo a ficha; sin altas ni borrados de clientes registrados del 30/11 al 02/12. Dos citas del miércoles repetían nombre y matrícula de una cita previa sin ficha (`a7206d → a271db`, `a25e31 → a2a4fc`); en el segundo caso el teléfono sí estaba en la primera cita. No está confirmado cuál motivó el WhatsApp. La versión publicada permite guardar la cita como pendiente y el selector de clientes consulta fichas, no contactos de citas. Corrección instalada exclusivamente en Demo Montiel el 06/12, build `EM62WDXn`: en nueva cita, consulta por matrícula exacta y permite reutilizar nombre y teléfono previa confirmación, sin crear fichas, sin vincular por nombre y sin cambiar la política fiscal. Verificado en navegador de la demo: peritaje previo sin ficha → nueva cita → reutilizar contacto → guardar y comprobar ambas citas sin alta ni duplicado; API anónima bloqueada, aislamiento comprobado, pruebas retiradas. Respaldo `contactos-cita-1796548328619`. Sin cambios en producción ni comunicaciones. La ficha provisional con código sigue siendo una mejora distinta; esta corrección no la implementa.

## Clientes y facturación — ficha borrada con factura (01/12/2026)

- [ ] **Revisar identificadores fiscales extranjeros y conservar la protección en futuros despliegues.** Publicada el 01/12/2026, con autorización de Francis, la protección limitada a `local` (FILATECNICA S.L.) y `demototal`: una ficha con referencias no se puede archivar ni borrar físicamente; las fichas sin referencias pueden archivarse y restaurarse. La emisión de facturas completas y rectificativas exige nombre e identificación española válida y conserva una copia de los datos fiscales para las nuevas facturas. La aplicación es compartida, pero se conserva el comportamiento de los demás tenants; una prueba con otra empresa e identificador extranjero comprobó su emisión anterior. Ensayo aislado de referencias, archivo/restauración, emisión, rectificativa, PDF, albarán, TPV, concurrencia y separación de empresas; DemoTotal verificó navegador, factura sintética `A-2026-4` no remitida, PDF e impresión, además de archivo/restauración. En producción solo se verificaron versión servida, salud, página de clientes y lectura de clientes y facturas de Filatecnica; sin facturas de prueba ni cambios en datos reales. Lint dirigido sin errores y compilación correctos. Respaldo comprobado `/opt/backups/facturacion-local-20261201/antes.tar.gz`, build `BKUDvJZ1`. El código publicado está conservado en `scripts-tmp/candidato-facturacion` y `scripts-tmp/frontend-facturacion`; el árbol principal tiene cambios distintos sin integrar, por lo que hay que incorporar y verificar esta corrección antes de desplegarlo para evitar perderla. El bloqueo exige NIF/NIE/CIF español: revisar antes de facturar clientes con identificadores extranjeros, también en Filatecnica; el impacto detectado en un borrador de Montiel no se ha alterado y la validación no se aplica a Montiel. En la factura histórica `3-2026-3`, la ficha de Inmaculada López Carrillo fue borrada y Francis confirmó que la ficha existente corresponde a la misma persona. A petición de Francis, el 01/12/2026 se recuperaron únicamente esa factura y su ficha original desde la copia de Filatecnica del 09/11 a `demototal`, sin sobrescribir datos existentes ni copiar registros de envío: reproducción original verificada en base, listado, impresión y PDF. Después, SOLO en la demo de Facturación `https://app.filanex.es:40925/ventas`, se probó vincular la factura a una ficha ya existente en DemoTotal cuyo DNI coincide con la ficha 425 de la copia y cuya identidad confirmó Francis. Copia previa verificada en `/root/copias-demo-facturacion/inmaculada-1796128638905`; solo cambió la referencia de la factura de prueba, se conservaron ambas fichas y el número e importes. Listado, PDF, impresión con el DNI y bloqueo de archivo de la ficha vinculada comprobados. La ficha original contiene un marcador SIN-NIF, no un DNI, y no tiene dirección fiscal; la factura es histórica y la copia consultada no contiene registro fiscal asociado. El DNI que aparece en la reproducción de prueba procede de la ficha asociada, no acredita los datos que figuraban en el documento original. El formato y cabecera son los de la demo, no se ha recuperado un PDF original. Para imprimir en demo se instaló allí el sello de pagada que faltaba. Francis autorizó expresamente el 01/12/2026 vincular la factura real a la ficha 425. Antes de hacerlo se comprobó que la factura real era idéntica a la copia, que la ficha borrada no existía, que la ficha 425 conservaba el DNI válido y que no se encontró registro fiscal vinculado. Se respaldaron y verificaron los registros en `/root/copias-facturacion-real/inmaculada-1796129216726`; solo se cambió la referencia del cliente de la factura, conservando el número, importe y demás campos. Se comprobó en producción el listado, los datos de impresión, el PDF y la impresión desde el navegador; no se enviaron datos fiscales. El DNI mostrado procede de la ficha actual: no demuestra qué constaba en la factura original, cuyo PDF sigue sin recuperarse. Queda pendiente revisar identificadores fiscales extranjeros y conservar esta protección en futuros despliegues.

## Energía — OCR al importar un suministro (30/11/2026)

- [ ] **Contrastar con la factura que dio el fallo.** Publicada con autorización la lectura y vista previa de precios en €/kWh, días facturados y término de energía sin impuestos (build `B61sX1As`, anterior `Qek1K0Jz`, respaldo `filanex-montiel-1796067259594`). API verificada con OCR simulado para luz, gas y datos ausentes; lint sin errores y compilación correctos. Verificados la versión pública, el bundle y la protección de la ruta OCR. No se modificaron datos; queda comprobar la extracción real con la factura original.

- [ ] **Completar la prueba de la comparativa 3.0TD en la demo Energía.** Candidata accesible en `https://app.filanex.es:40924/energia/estudios`, con acceso restringido a la cuenta de `demototal` y base `filanex_demototal`. Verificada la API remota: bloquea el acceso anónimo y ajeno, no muestra ahorro con oferta vacía y guarda el borrador anonimizado con 1.505,32 € facturados frente a 1.404,97 € simulados. Falta repetir el circuito con la sesión del usuario y probar el OCR con el PDF original anonimizado. No publicada en la aplicación compartida.

- [ ] **Alta de titular y comercializadora desde la factura (IA): confirmar en la sesión del usuario (01/12/2026).** Publicada con autorización; el 01/12/2026 10:25 el usuario ordenó activarla para todos los usuarios finales (`usaAltaFacturaIA = () => true` en `server/src/routes/energia.js`; copia previa en `/opt/backups/pre-alta-factura-ia-1/energia.antes-activar-todos.js`). Verificado: responde activada en `local` (tenant del usuario), `demototal` y `rolusur`; Energía no está activada en montiel, gasen ni las demás demos. Build `Cb2Z8LL6` (anterior `Do76RbVH`), respaldo `/opt/backups/pre-alta-factura-ia-1`. Verificado en producción con DemoTotal: Abacería 2.0TD con titular único vinculado, dirección completa, UniEléctrica, desglose guardado y sin duplicados; corregido el CUPS leído con O en lugar de 0. Falta que el usuario importe Naca 3.0TD en DemoTotal y ampliar a otras empresas solo con autorización. La copia `/opt/filanex-release-ia-test` del servidor contiene `.env`; borrarla cuando se confirme.

## Ventas — búsqueda de artículos en albaranes (11/12/2026)

- [ ] Pendiente comprobar el buscador con una sesión de Ventas en producción. Publicado para todos el 11/12/2026: `CaMxYhd1` sobre `B8-Z90h7`, con reversión `/root/reversion-filanex-B8-Z90h7-albaran-20261211.tgz`. Se verificaron `/api/version`, `/api/health`, la coincidencia exacta del archivo servido y el 401 de la ruta de búsqueda sin sesión. La candidata pasó la prueba completa en Chromium y MongoDB local aislado: 35 coincidencias en dos páginas, selección con teclado y ratón, guardado, reapertura y actualización correcta de stock. No se escribieron datos de prueba en producción.

## Ventas — impresión de albaranes (26/11/2026)

- [ ] **Completar la comprobación en una sesión de usuario y del correo.** Corrección de detalle adicional e importe con IVA publicada con autorización, build `Qek1K0Jz` (anterior `CvrsB7ja`), respaldo verificado `filanex-albaranes-1795721626263`. El detalle se conserva al reabrir y guardar; se imprime en renglones separados. El precio unitario sigue sin IVA y el importe de línea incluye cantidad, descuento e IVA. Ensayo de navegador con API simulada (editar, guardar, reabrir, imprimir valorado y sin valorar; 48 líneas en cuatro hojas), PDF, lint sin errores y compilación correctos. En producción se verificó la versión pública, la generación de ambos PDF con un albarán de Filatecnica en solo lectura y la aparición del detalle y del importe con IVA en un PDF con datos de prueba sin guardar. No se alteraron albaranes ni plantillas ni se enviaron correos.

## Compras — titular de los tickets (24/11/2026)

- [ ] **Confirmar el primer ticket real después de publicar**: corrección general autorizada y publicada directamente en producción, build `CM4ZvZgj`, sobre la base `51b8fae`; sin commit ni push. Solo la corrección de tickets y su ayuda/Nexo. Se comprobó la versión pública, el bundle y la salud de la API. Respaldo revertible en `/root/copias-ticket-proveedor/1795524752469`. Prueba HTTP aislada con OCR y persistencia simulados: coincidencia única por NIF, guardar y reabrir, corregir/vaciar el NIF, duplicidad y aislamiento entre empresas. No se modificaron tickets históricos ni datos de negocio. No se publicó el trabajo pendiente de Taller.

## Rolusur — configuración del inicio de numeración (10/11/2026)

- [ ] **Autorizar publicación de la corrección general de Ajustes → Series**: la incidencia de la factura concreta ya está corregida en producción por petición del usuario, que confirmó no enviada al cliente. `A-2026-1` pasó a `A-2026-17`, mismoId `6af1c350f96097eeac8701e3`, cliente, fecha, conceptos e importe688.25€ conservados; próxima18. Sin envíosAEAT previos, solo un registro y ninguna factura17 existente. Respaldo completo verificado en `/root/copias-rolusur-factura17/2026-11-10T092404623Z`; ensayo aislado con copia mínima, PDF17 y emisión de prueba18 encadenada a17, bases temporales retiradas. Reparación aplicada con pausa controlada de unos segundos, originales conservados en respaldo y trazabilidad en auditoría; actualizados número, huella,XML,QR y contador, otros datos intactos. Comprobación pública real: API/listado/detalle17 antes y después de recargar, XML coherente, PDF e impresión navegador de la plantilla propia17 en una página; AjustesSeries18 antes y después de recargar. Sin errores de navegador ni facturas reales adicionales. Informes `ensayo.json`, `aplicacion.json`, `verificacion-produccion.json` y PDF en respaldo. La reparación de la factura no desplegó código; posteriormente se publicó exclusivamente el IBAN dinámico por empresa, autorizado el10/11 (`1ed21bf`, build público `DKnQtoEj`, respaldo y verificación en `/root/copias-iban-general/1794337464452`, ensayos aislados incluidos los10formatos existentes en `/root/pruebas-iban-general-1794337604576`). Esta publicación NO incluye la mejora general de Series ni los cambios de Montiel; facturas, numeración y formatos guardados conservados. Filatecnica tiene vacío el campo IBAN en Configuración: no inventar ni copiarle la cuenta de Rolusur. La causa general sigue preparada sin publicar en worktree `scripts-tmp/publicacion-editor-20261109`: acción administrativa explícita «Configurar próxima factura», POST `/api/empresa/series/proxima-factura`, comparación atómica del contador esperado, solo avanza y rechaza conflictos/retrocesos; ayuda/Nexo/novedades actualizados. 6/6 pruebas sin omitidas, navegador configura17/guarda/recarga/emite17y18/muestra19, aislamiento, concurrencia200/409, regresiónFilatecnica40 y WhatsApp; lint0errores50avisos previos/build local `CISYncJN`. Evidencia `scripts-tmp/resultado-series-inicio-20261110.txt`. Falta autorización para publicar esa mejora general; no presentarla como desplegada. Cambios de Montiel y prueba pendiente de formatos preservados.

## Rolusur — logo y guardado de formatos (09/11/2026)

- [ ] **Obtener confirmación de Rolusur al colocar el logo en su sesión**: corrección compartida del editor PUBLICADA con autorización el 09/11/2026, commit `3ecf070702ee550c527372929a665c38bfb3e45c`, build HTTPS `UKCiOfEb`. Respaldo verificado en `/root/copias-editor-rolusur/20261109t131810687z` (114 archivos, 1640 documentos Mongo, código/dist y archivos previos; resultados en `despliegue.json` y `verificacion-publicada.json`). En la versión pública, tenant/base temporales: 24/24 guardados simultáneos HTTP 200, conflicto entre sesiones 200/409; navegador real: logo de Rolusur cargado, subido, movido 16 veces, guardado y reabierto con posición e imagen conservadas, sin errores 500. Consulta de formato y logo reales HTTP 200; formato real idéntico antes/después de comprobar; acceso cruzado desde pruebas bloqueado con 403. Entorno temporal retirado. Cliente avisado de exportar JSON antes de recargar si conserva cambios locales. Ayuda, Nexo y novedades publicados; cambios pendientes de taller excluidos. No se han contestado ni cerrado propuestas. Publicación realizada desde worktree separado `scripts-tmp/publicacion-editor-20261109` para conservar el trabajo local pendiente: `origin/main` y producción avanzaron primero a `3ecf070` (editor) y después a `76723b0` (Series, build `DrSrcSqU`, publicado y comprobado el 09/11: Filatecnica muestra próxima factura40 en API y navegador, facturas y contadores intactos; respaldo y resultados en `/root/copias-series/20261109t145119795z`). El editor sigue incluido. La rama local principal sigue en `bcc525f` con sus cambios sin confirmar; no sobrescribirlos al sincronizar.

## Montiel — revisión del 09/11/2026

- [ ] **Confirmación de Raquel del circuito de citas publicado el 25/11/2026**: build `lVWx4SKF`, respaldo verificado `filanex-montiel-1795588306756`. Solo Montiel: cita normal o de peritaje sin ficha, confirmación de la ficha sugerida por matrícula, recepción sin reasignar titular y NIF válido en altas normal y rápida. Se mantuvo la facturación de aseguradoras sin la nueva restricción; no se añadió índice único ni se corrigió el histórico. Candidato probado en navegador y API con Mongo temporal, regresiones de Taller e impresión superadas en desarrollo; producción comprobada mediante salud, versión, hash y rutas protegidas, sin operaciones de prueba sobre datos reales. No se comunicó a Raquel ni se cambiaron propuestas. Aparte: revisar identificadores extranjeros, alta simultánea e identidades pendientes de consolidar.

- [ ] **Validar con Francis las citas pendientes de identificar, solo en demo (25/11/2026)**: build `D-F9BAud`, respaldo y resultado `cita-pendiente-1795569656309`. Cita normal y de peritaje admiten datos de contacto sin alta de cliente; una matrícula conocida solo propone la ficha y la selección se confirma en la cita. Recepción no hereda una ficha sin confirmar ni cambia el titular de un vehículo existente al convertir la cita. Las nuevas fichas ordinarias exigen NIF válido; una orden no genera factura si el destinatario carece de ficha activa con NIF válido. Ayuda y Nexo actualizados. Prueba de navegador en la demo: peritaje reabierto y vuelto a guardar sin crear ficha, vinculación a una ficha existente y reapertura, sin modificar su vehículo; datos sintéticos retirados. Prueba local con Mongo temporal: altas con solo teléfono rechazadas, un alta de ocho simultáneas para el mismo NIF normalizado, aislamiento entre empresas, ficha antigua editable, recepción antes y después de confirmar, y facturación bloqueada si falta el NIF. Producción intacta; no se corrigieron duplicados existentes ni se contactó con Raquel. Antes de extender la regla a producción, confirmar casos de documentos fiscales extranjeros y destinatarios de aseguradoras.
- [ ] **Confirmación de Raquel tras la publicación del 25/11/2026**: con permiso expreso de Francis se publicaron únicamente el medio de pago de la franquicia, la corrección de fechas y adjunto PDF en Cortesías y el requisito de NIF válido o teléfono en las altas normal y rápida de Clientes. Ayuda y Nexo actualizados. Build público `deIrVjvl` (reemplaza `0PcNQdR_`); respaldo y evidencia en `/root/copias-montiel-mejoras/filanex-montiel-1795567533290`. Candidato probado por API con Mongo temporal y almacenamiento local: altas y reapertura, franquicia guardar/corregir/vaciar sin alterar factura, fechas válidas/obsoletas y PDF íntegro, privado entre empresas y protegido contra sobreescritura o borrado de su préstamo. Compilación, lint sin errores, 14 pruebas aprobadas y 1 omitida; regresión e impresión generales superadas en el entorno de desarrollo. En producción se comprobó salud, versión, hash del frontend y acceso anónimo bloqueado, sin escrituras de prueba ni migración de datos. Las consolidaciones y otros controles de la demo no se publicaron. Impresión de trabajos de Montiel sigue abierta: falta una orden concreta y una captura. Borrador para Francis; no se ha enviado ni cambiado estados de propuestas.
- [ ] **Modalidad de pago de la franquicia al entregar el vehículo**: propuesta `6afda15729c8a4feb099f3b2` del 18/11, sin responder ni cambiar de estado. Implementada y verificada solo en la demo de Montiel el 25/11, build `DHTAF1_r`, respaldo/evidencia `franquicia-1795566142344`. Navegador real: ausente al finalizar y al entregar sin franquicia; guardar al entregar con franquicia, recargar, cambiar y dejar sin registrar. API rechaza medios inválidos y usos sin franquicia o antes de entrega. Sin solicitudes de cobro, factura e importe intactos; retirados los datos sintéticos. Ayuda y Nexo actualizados en demo. Sintaxis, lint, build, regresión Taller con Mongo temporal y 12 comprobaciones de impresión aprobadas; npm test 5 correctas y 1 omitida. Producción sin cambios. En la propuesta distinta de impresión no consta adjunto nuevo ni orden concreta; las pruebas generales no sustituyen reproducir ese fallo.
- [ ] **Confirmar identidad y titularidad antes de ampliar la consolidación (24/11)**: inventario renovado en solo lectura, 4043 fichas reales y 339 parejas candidatas (154 fuertes, 178 para revisar, 7 conflictos fiscales). La demo accesible tiene 4031 fichas, índices únicos activos y conserva 4053→4063; 15 comprobaciones web/PDF y 16 de identidad correctas el24/11, con fichas temporales retiradas. La simulación inicial de 486/4143 quedó superada el 24/11: Francis confirmó identidad y autorizó conservar 486. SOLO demo de Montiel: la cita del 26/10 de 5041KVX pasó a 486; 4143 archivada con enlace a 486, sin borrar ni copiar sus datos ni modificar la OT-000066. Respaldo de 53 colecciones y reversión comprobada incluso tras fallo parcial; respaldo `consolidacion-4143-486-1795557563993`. Bloqueo de alta con solo nombre y actualización de Nexo instalados solo en demo tras respaldo `minimo-identidad-1795557609791`; comprobado HTTP 409 sin crear ficha y, por API, 486 activa, 4143 visible como archivada y cita/orden en 486. Circuito visual de alta verificado el 24/11 en navegador de la demo (5 comprobaciones): alta normal bloqueada con solo nombre o con marcador SIN NIF sin teléfono, formulario conservado, ficha candidata 486 visible, alta con NIF válido y reapertura tras recargar; alta rápida desde Órdenes bloqueada con solo nombre y admitida como provisional con teléfono válido y marcador SIN NIF. Fichas y cuenta de prueba retiradas; ninguna orden guardada. Evidencia `verificacion-formulario-alta-1795558131051.json` en el respaldo privado de demo. La ayuda visual está actualizada en el código local, pendiente de instalar. La simulación 1707→2090 (1251NRN, OT79) sigue sin aplicar por falta de confirmación. Mantener 4047/3447KMD separado y no mover 4051/4193 hasta aclarar los vínculos. Nuevo caso 4205/4209 (7670HKP, OT105 y cita del23/11) todavía fuera de la copia. Cuatro referencias directas a fichas inexistentes conservadas hasta identificar al cliente. Informe y borrador no enviado en `scripts-tmp/decision-clientes-montiel-20261124.html`; evidencia `scripts-tmp/inventario-clientes-montiel-20261124.json`, `scripts-tmp/contraste-adecuacion-montiel-20261124.json`, `scripts-tmp/verificacion-caso-confirmado-montiel-20261124.json` y `scripts-tmp/verificacion-identidad-montiel-20261124.json`. Sin cambios en producción, publicación, mensajes ni estados de propuestas.

- [ ] **Revisión de Francis del primer caso consolidado SOLO en demo (20/11, 4053→4063)**: Francis confirmó identidad común y principal4063 el20/11 a las09:24. Ensayo reversible completado y dejado aplicado en la demo accesible: cita normal05/10 de3862KVY apunta ahora a4063;4053se conserva archivada con código/datos y referencia interna `consolidadoEn` a4063. Vehículo, peritaje28/09, OT36/OT49, ficha4063 y documentos sin modificar. Respaldo completo de53colecciones, archivos BSON releídos desde disco e índices registrados; pausa exclusiva de `filanex-demo-web` para evitar escrituras concurrentes. Fallo inyectado tras primera escritura recuperado exactamente; aplicación y reversión completas restauran todas las huellas; repetición interna detectada sin escrituras ni segunda auditoría. Solo cambian2documentos y1evento de auditoría. Navegador público:10comprobaciones antes y15después correctas, ambas citas y órdenes completas accesibles, búsqueda por matrícula propone solo4063,4053solo visible con Incluir archivados. PDF de ambas órdenes conservan exactamente texto extraído y páginas (1cada uno); no se certifica igualdad binaria ni justificante de cita, que guarda antes de imprimir. Consultas/reapertura sin guardar cambios sobre documentos históricos, sin escrituras de negocio ni excepciones de navegador; cuenta temporal retirada. Enlace entre fichas conservado internamente/motivo, sin botón de redirección. Evidencias locales `scripts-tmp/consolidacion-4053-4063-antes-web-validado-20261120.json`, `scripts-tmp/consolidacion-4053-4063-aplicacion-validada-20261120.json`, `scripts-tmp/consolidacion-4053-4063-despues-web-20261120.json`. Respaldo remoto privado `consolidacion-4053-4063-1795163625586` y comparación web `web-consolidacion-4053-4063-1795163540531` bajo `/root/copias-demo-accesible/montiel-web-20261119214741`. Código/build demo `mIrNQ9zj` y aplicación compartida intactos; ninguna conexión a BD real durante consolidación. No se responde ni se cierran propuestas ni se autoriza reparación real. Resto de identidades/principales por confirmar; no extrapolar esta confirmación a otros grupos. Los diagnósticos inferiores describen el estado previo a este ensayo.

Prevención de duplicados reforzada e instalada SOLO en la demo accesible el20/11, build actual `mIrNQ9zj`. Auditoría de altas normal/rápida/importación/OCR/TPV: controles comunes en el modelo. Nueva reproducción aislada acreditó4fallos: justificación permitía repetir provisional con mismo nombre/teléfono, nombre sin datos diferenciadores, edición de una excepción hacia otra ficha y10altas simultáneas aceptadas. Corregido: exigir NIF españoles válidos distintos o teléfonos presentes y sin coincidencias entre candidatos; conservar clave única determinista también en excepciones justificadas. No elimina la posibilidad de identidad oculta por datos inventados/totalmente distintos, ni acredita identidades reales por teléfono.8/8nuevas pruebas y16/16integridad correctas; regresión API/UI de taller y36comprobaciones de impresión servidor/navegador/PDF correctas; npm test5correctas/1omitida previa; lint0errores49avisos previos/build correcto. Ayuda/Nexo/novedades actualizados. Verificación desde la URL demo:15comprobaciones funcionales (conflicto, candidatos, justificación insuficiente, formulario/PDF conservados, homónimo diferenciado, reapertura, edición bloqueada,10altas simultáneas→1ficha, ayuda/novedad y bloqueo de propuestas). Respaldo/evidencia `/root/copias-demo-accesible/montiel-web-20261119214741/identidad-1795157918407/resultado.json` y `verificacion-final.json`; huellas de clientes/vehículos/citas/órdenes idénticas tras retirar exclusivamente las fichas y cuenta temporales; códigos de prueba demo consumidos sin rebobinar. Aplicación compartida intacta, sin fusiones ni respuestas/estados. El primer lanzador SSH agotó tiempo al cerrar tras imprimir todas las comprobaciones; verificación posterior independiente terminó correctamente y acreditó retirada de cuenta/fichas, servicio/build y SHA256idéntico del código instalado. No se repitió despliegue. Siguen pendientes revisión de Francis, identidades/principal confirmados y reparación reversible del histórico antes de solicitar publicación general.

Búsqueda de citas actualizada solo en la demo el20/11, build de aquella comprobación `pZFH6n71` (incluida en el build actual `mIrNQ9zj`): incluye citas normales y peritajes desde ambas pestañas, con columna Tipo; conserva el tipo al abrir y vuelve a agendas separadas al vaciar la búsqueda. Ayuda/Nexo/novedades actualizados. Caso3862KVY reproducido antes (05/10 solo en Citas,28/09 solo en Peritajes) y comprobado después por nombre y matrícula.30comprobaciones correctas en la versión final, sin excepciones; huellas de clientes/vehículos/citas/órdenes idénticas, aplicación compartida intacta. Evidencia final `/root/copias-demo-accesible/montiel-web-20261119214741/busqueda-citas-1795157332257/resultado.json`; reproducción inicial y28comprobaciones en `busqueda-citas-1795157138826/resultado.json`. Lint dirigido0errores, sintaxis/build correctos con avisos previos; npm test5correctas/1omitida. Regresión completa de taller e impresión (servidor/navegador/PDF,2formatos×4órdenes y4casos extremos) correctas el20/11. Sin fusiones ni respuestas a propuestas. Pendiente confirmación de Francis. Límite preexistente detectado: API de citas devuelve hasta500registros antes de filtrar por texto en cliente; no cambiado en este ajuste, revisar antes de certificar búsquedas de históricos mayores. Los builds citados a continuación corresponden a comprobaciones anteriores.

- [ ] **Completar con Francis la revisión funcional de la demo independiente (acceso confirmado por él el20/11)**: acceso `https://app.filanex.es:40923`, cuenta `demo@montiel.es`, contraseña elegida por Francis y sincronizada manualmente el19/11. Versión `montiel-web-20261119214741`. Aviso naranja corregido solo en esta demo el19/11 a las23:25, build `LT8pA-zQ`: «DEMO DE PRUEBAS — Estás en una copia independiente. Los cambios realizados aquí no afectan al programa real.» Lint dirigido sin errores y build correcto; navegador antes/después, ocultación en entorno producción y clase de exclusión de impresión verificadas; aplicación compartida idéntica. Evidencia en `aviso-1795127113026/resultado.json` dentro del respaldo. Acceso de `demo@montiel.es` sincronizado a las23:15 con la contraseña elegida por Francis en la demo original, sin modificar aquella cuenta; posteriores cambios de contraseña NO se sincronizan automáticamente. Código, servicios, MongoDB autenticado y archivos propios; copia de las 21 colecciones de `filanex_demomontiel_20261118t053425657z`, no datos ficticios salvo ejemplos identificados. Se mantienen las exclusiones de seguridad de esa copia (contactos/bancos, secretos y adjuntos); no sirve para verificar NIF reales. Correo, WhatsApp, AEAT, escritura de propuestas y conexiones externas bloqueados. Respaldo y evidencia en `/root/copias-demo-accesible/montiel-web-20261119214741`; resumen de instalación `/root/filanex-demo-accesible.json`; verificación `verificacion-web.json` con 23 comprobaciones correctas desde la URL pública: login real con cuenta temporal retirada, versión, lecturas y logo, acceso sin sesión y archivos ajenos bloqueados, coincidencia duplicada con candidatos, seleccionar/borrar/vaciar/guardar/reabrir orden, conflicto visible sin perder formulario, PDF y datos de impresión, prueba ausente en base origen y versión compartida intacta. Ejemplo conservado: cliente4203, matrículaDEMOC960, ordenOT-000106, enlace `https://app.filanex.es:40923/taller/ordenes?abrir=6aff70704e08ed2c1f17a207`. Ajustes de la prueba de aceptación: esperar activación inicial del service worker, navegación sin esperar inactividad de conexiones persistentes, teléfono exclusivo por ejecución y comprobar notas vacías como null o cadena vacía (el servidor usa null). No se ha cambiado código de aplicación por esos ajustes ni rebajado las pruebas existentes. Pendiente revisión de Francis y decisiones de identidades/reparación reversible; las fichas antiguas NO se han fusionado. La demo original en la aplicación compartida conserva su versión: para probar las correcciones debe usarse la dirección con puerto40923. Sin autorización para publicar en la aplicación compartida ni enviar/resolver propuestas.

- [ ] **Integridad instalada en la demo independiente (19/11, sin publicar en la aplicación compartida)**: prevención centralizada de identidades, conflictos visibles conservando formulario/PDF, relaciones cliente–vehículo y cambio explícito de titular sin reescribir órdenes históricas; archivo en lugar de eliminación física de clientes, vehículos, órdenes, citas, préstamos y valoraciones. Ayuda/Nexo/novedades preparados. No activar automáticamente índices de Cliente: alta/cambio de identidad bloqueados con `IDENTIDAD_NO_PREPARADA` si faltan los índices; preparación explícita solo en bases desechables de pruebas. Antes de publicar falta contrastar/normalizar las 4028 fichas y resolver las coincidencias de la empresa: diagnóstico de demo detecta 192 grupos por nombre pendientes, NO 192 duplicados confirmados. La demo sustituye NIF y elimina contactos: no usarla para certificar fiscalidad real. Mongo actual sin transacciones; NO ejecutar consolidación multirregistro genérica ni cambiar topología. Pendientes confirmar identidades y principal de los grupos 4053/4063, 4051/4193 (4047 separado hasta confirmar), 486/4143 y 1707/2090; conservar 3447KMB como Kia Stonic, no cambiar a KMD. Evidencias en `scripts-tmp/resultado-integridad-*-20261119.txt`. No se han fusionado fichas, reparado datos reales, publicado ni respondido/cerrado propuestas. Resultado final 19/11: 16/16 casos de integridad correctos (incluido bloqueo sin índices, altas simultáneas y aislamiento); regresión API/UI de vaciado, reapertura, conflicto con PDF conservado, historial y archivo correcta; impresión servidor/navegador/PDF correcta en 4 casos sintéticos y 8 combinaciones de los 2 formatos y 4 órdenes de la demo (OT58/86/81/56). Sintaxis correcta; npm test 5 correctas, 1 omitida de Series; lint sin errores (49 avisos) y build correcto con avisos de tamaño/importación. Estas pruebas no equivalen a confirmación de Raquel ni a ensayo de consolidación. Falta confirmación de identidades, diseño/ensayo reversible de reparación y preparación de datos/índices antes de solicitar publicación.

- [ ] **Recibir de Raquel orden/matrícula, pasos, captura y PDF para reproducir la impresión en demo**: petición ENVIADA con autorización expresa de Francis el18/11 a las10:45, como Soporte FILANEX. Por límite de1500caracteres por respuesta se distribuyó en las dos propuestas pertinentes: revisión general en `6ae9d93ef30906d6d4b990f7`, con el PDF `Comunicacion_Montiel_revision_y_medidas_2026-11-18.pdf` adjunto; solicitud de evidencias de impresión en `6ae9d6fcf30906d6d4b98fc5`. Ambas siguen PENDIENTES, sin cerrar ni dar correcciones por realizadas. API pública contrastada con sesión de Montiel: respuestas completas y estados correctos; descarga PDF200 ySHA256idéntico, sin sesión401. Respaldo previo/resultado en `/root/copias-respuestas-montiel/1794995134243`, evidencia local `scripts-tmp/resultado-respuesta-montiel-20261118.json`. NO se envió correo: Francis indicó que también lo enviaría él. Adjuntos publicados previamente en commit `51b8fae`, build `nioZOpzL`, respaldo `/root/copias-propuestas/1794994152097`, verificados por Francis antes de autorizar estas respuestas. Pruebas previas de Recortes/ImprPant consecutivos y versión pública con dos tenants/bases temporales: Ctrl+V, PDF, envío/reapertura, aislamiento401/403,0errores; entornos temporales retirados. El atajo Win+Shift+S no se certificó. Ayuda, Nexo y novedades publicados. Cambios pendientes de taller NO publicados.

- [ ] **Proteger histórico frente a borrados y reparar enlaces confirmados (18/11, sin publicar)**: criterio expreso del usuario: no permitir borrar nada con histórico/dependencias que afecten al programa; el responsable técnico debe identificar los casos, no trasladar esa decisión al usuario. Contraste integral del registro a las08:52peninsulares:3061operaciones,93DELETE(91HTTPcorrectos),86borrados de entidades contrastados. Seis borrados dejaron7referencias en documentos anteriores al borrado:3clientes→OT56+factura borrador+2citas;3órdenes borradas01/10→préstamo3738MLG y PER2(4852MMZ)/PER4(7176KHH). Código publicado de cliente solo mira historial de vehículos, elimina vehículos/adjuntos asociados y propone borrar primero historial: retirar ese consejo; bloqueo debe cubrir todas las dependencias. Órdenes eliminan registro, entrada de historial y rutas de fotos/firma/PDF sin proteger referencias desde valoraciones/préstamos. Citas/préstamos/valoraciones también permiten eliminación física: revisar conservación, archivo/baja/anulación según entidad y guardas en servidor.33eventos corresponden a cuentas explícitas de verificación en la base real; NO repetir pruebas de escritura ahí.85errores/conflictos con detalle vacío;66HTTP500deformatos(22el06/10,15el28/10,29el30/10), todos anteriores a corrección compartida publicada09/11; no afirmar que persisten hoy ni republicar sin necesidad. Informe de9páginas generado/verificado `documentos/Informe_Montiel_integridad_duplicados_borrados_actividad_2026-11-18.pdf`; anexo3061eventos+85errores+86borrados+7referencias `documentos/Anexo_Montiel_registro_actividad_verificado_2026-11-18.xlsx`; fuente `scripts-tmp/auditoria-integral-actividad-montiel-20261118.json`. Sin cambios de producción, respuestas ni estados. Falta implementación, reparación reversible en demo, validación integral y autorización antes de publicar; informe no enviado al taller.
- [ ] **Corregir prevención de duplicados en altas (investigación18/11, sin publicar)**:149fichas actuales creadas desde01/09 (35septiembre/81octubre/33noviembre;13PENDIENTE), listado `documentos/Altas_clientes_Montiel_desde_septiembre_2026.xlsx`. El usuario confirma que las posteriores al31/08 nacieron en Filanex. Auditoría real registra POST `/api/clientes/rapido` HTTP201 a milisegundos de las altas4051/4053/4063/4143/4193. Código publicado: al introducir NIF solo compara NIF y omite nombre+teléfono.4053/4063 y4051/4193 comparten nombre y teléfono exactos pero NIF diferentes;4053 tiene marcador pendiente,4051 NIF no válido según validador actual;4063/4193 NIF válidos.486/4143 mismo nombre y teléfonos distintos, primera con NIF pendiente. No afirmar identidad confirmada. Reproducción del controlador publicado con modelos simulados en memoria:3casos crean otra ficha (NIF nuevo frente a pendiente; teléfono con distinto formato; nombre abreviado); control exacto sin NIF reutiliza ficha. Sin NIF compara nombre completo+teléfono literal, sin normalizar teléfonos ni contemplar teléfono2. Índices reales sin unicidad salvo_id: riesgo concurrente pendiente de prueba, NO causa acreditada de casos separados por días. Resto de vías de alta/importación/facturación con criterios distintos: unificar y validar en entorno aislado antes de publicar. Evidencia `scripts-tmp/causa-duplicados-altas-montiel-20261118.txt` y `scripts-tmp/reproduccion-causa-duplicados-montiel-20261118.json`. Producción solo lectura; pruebas en memoria sin escrituras MongoDB; sin fusiones/respuestas/estados. Falta implementación y validación integral. No atribuir las altas posteriores a la base antigua ni inferir pantalla/usuario exactos únicamente por la ruta registrada.
- [ ] **Validar las correcciones en la demo aislada de Montiel antes de publicar**: copia ACTUALIZADA desde Montiel real y verificada el 18/11/2026 a petición expresa del usuario. Usuario `demo@montiel.es`, contraseña sin cambios, tenant `demomontiel`, nueva base `filanex_demomontiel_20261118t053425657z`; bases anteriores `filanex_demomontiel_20261109t120011181z` y `filanex_demomontiel` conservadas. Respaldos completos de origen, demo anterior y archivos previos en `/root/copias-montiel-demo/20261118t053425657z` (218 archivos contrastados con SHA-256; evidencia `verificacion-actual.json`). Copiadas y contrastadas 21 colecciones: 4028 clientes, 197 vehículos, 86 órdenes, 258 citas, 32 valoraciones, 8 préstamos y 13 formatos, entre otros. Contactos/bancos de clientes, credenciales, colas, firmas, fotos y adjuntos excluidos; nombres, matrículas y textos conservados para reproducir casos: NO es anonimización completa. Correo, IMAP y AEAT desactivados, certificado y SEPA ausentes, sin cuenta WhatsApp ni vínculo de asesoría. API pública de empresa/órdenes/vehículos/formatos/clientes HTTP200 y logo demo200 comprobados; acceso al logo real desde demo bloqueado403. Prueba de escritura aislada superada frente a la base real y demos anteriores; marcador retirado. Base original contrastada sin alteraciones durante la copia. Primera tanda de comprobaciones locales superada18/11 (detalle en el punto siguiente); queda completar la validación integral y mostrar resultados. NO se ha desplegado código ni respondido/cerrado propuestas. Reiterado18/11: las pruebas y copias NO autorizan publicación ni respuestas a Montiel/Raquel.
- [ ] **Completar validación integral de Montiel antes de publicar**: primera tanda del18/11 superada sobre código local pendiente: regresión API+BD temporal+formulario real (vaciar/guardar/reabrir, selección/borrado sin cierre, cambio de vehículo/titular/historial, alta incompleta bloqueada, eliminación de orden y protección de historial); editor24guardados, conflicto200/409 y fallo/reintento; impresión servidor+navegador+PDF con2formatos actuales y OT58/86/81/56, más75trabajos/42líneas y descripción multipágina sin recortes. Comprobación adicional OT78 de la copia ACTUAL en base temporal `filanex_test_*` retirada: edición y vaciado, fallo503 sin pérdida y reintento, cambio de vehículo/cliente e historial y búsqueda por matrícula; hashes de las10colecciones demo base intactos, sin errores de navegador. Evidencia local `scripts-tmp/resultado-taller-20261118.txt` y `scripts-tmp/resultado-montiel-datos-actuales-20261118.json`. WhatsApp4/4; lint0errores50avisos previos/buildBcNPJTWq. El cliente de pruebas se arrancó en puerto libre porque5173pertenecía a otro proyecto; adaptador externo solo cambia URL de pruebas, no aserciones ni archivos de pruebas existentes. NO se ha publicado código: la demo pública continúa con la versión compartida anterior. Falta integrar exclusivamente los cambios de taller con la última versión publicada, completar casos pendientes y enseñar los resultados antes de solicitar autorización.
- [ ] **Cortesías, propuesta del 13/11 `6af6bfeeade136444564850a`**: rectificar salida, devolución prevista y devolución real y adjuntar/descargar el PDF firmado en papel, implementado y verificado SOLO en demo de Montiel el 25/11, build `CGHhQ6hD`, respaldo y evidencia `cortesia-1795566704250`. Navegador: fechas guardadas y reabiertas tras recargar; fechas imposibles y edición obsoleta rechazadas; préstamo activo y devuelto conservan estado y vehículo intacto; PDF falso rechazado, PDF original recuperado byte a byte tras recargar, sin acceso anónimo ni sobreescritura; pruebas retiradas. Ayuda y Nexo actualizados en demo; lint, compilación, regresión e impresión de Taller correctas. La firma digital no se ha tocado. Pendiente autorización de publicación y confirmación de Raquel. Sin cambios en producción, respuestas ni estados.
- [ ] **Publicar las correcciones restantes de taller tras autorización** (el guardado compartido de formatos ya se publicó en `3ecf070`; no repetirlo): preparadas y comprobadas en local las rectificaciones, cambio de vehículo/historial, búsqueda por matrícula, impresión paginada y guardado de formatos. Falta autorizar el despliegue, comprobar la versión publicada y obtener la confirmación de Raquel antes de cerrar propuestas.
- [ ] **Revisar posibles clientes duplicados de Montiel, sin unir fichas automáticamente**: auditoría solo lectura18/11 sobre4028fichas reales, contrastadas porID con la demo actual (mismos4028). Detectadas336PAREJAS que afectan a550fichas distintas:153con indicios fuertes (nombre+teléfono/dirección),176dudosas y7con NIFválidos diferentes que NO deben fusionarse por el nombre. Ninguna pareja coincide por NIFválido idéntico.13fichas genéricas, como PENDIENTE, excluidas del cruce por nombre; compartir teléfono sin semejanza de nombre tampoco se considera duplicado.5parejas fuertes tienen enlaces de actividad; priorizar Juan José Martínez Castellano4053/4063 (cita en4053, vehículo+2órdenes+cita en4063), Juan Luis Sierra Gutiérrez4051/4193 y Serafín García Navas113/292. Auditoría incluye vínculos de7colecciones; préstamos enlazados por orden/cita, no por nombre; documentos sin ficha existente no se adjudican automáticamente. Informe privado local filtrable `scripts-tmp/informe-duplicados-montiel-20261118.html`, datos y estadística en `scripts-tmp/duplicados-montiel-20261118.json` y `scripts-tmp/duplicados-montiel-estadisticas-20261118.json`. NIF/contactos enmascarados en informes; originales solo leídos en memoria porque la demo los elimina. No se ha cambiado ninguna ficha, publicado código ni contestado a Montiel. Falta confirmar identidades y autorizar cualquier ensayo de consolidación en demo antes de tocar datos reales.
- [ ] **Actuar sobre el contraste completo de posibles duplicados de Montiel (18/11, solo lectura)**: revisadas las336parejas/550fichas en255grupos, cruzadas con8colecciones (197vehículos,86órdenes,258citas,1factura,0albaranes,1presupuesto,8cortesías,32valoraciones). Resultado:5parejas con actividad en ambas y matrícula común,1con actividad en ambas sin matrícula común,11con actividad solo en una y319sin actividad enlazada. Las6primeras corresponden a4grupos: Francisco Salado486/4143 (5041KVX, OT66), Juan José García de Lomas1707/2090 (1251NRN, OT79), Juan Luis4047/4051/4193 (3447KMD/KMB, OT100; NO corregir matrícula ni fusionar sin confirmar) y Juan José Martínez4053/4063 (3862KVY, OT36/49).4parejas tienen además riesgo del código de selección por nombre exacto, no fallo observado en cada selección.19parejas mencionan8documentos distintos sin ficha válida por coincidencia de nombre: contexto separado, NO atribuido como actividad; incluye nombres incompletos/homónimos.7conflictos fiscales conservados como NO fusionar. Las fichas sin actividad enlazada no se consideran borrables. Informe privado local con todas las parejas, filtros y detalle `scripts-tmp/informe-impacto-duplicados-montiel-20261118.html`; evidencia y análisis JSON junto al informe. Verificación independiente de conteos/enlaces, filtros336/6/11/319/7/19, búsqueda/detalles, móvil y sin conexiones externas ni errores: OK. NO cambios en datos, publicaciones, mensajes ni estados. Decidir con el usuario el ensayo reversible de los4grupos y las correcciones de selección/vinculación en demo.
- [ ] **Validar los enlaces antiguos cliente–vehículo**: contraste solo lectura18/11 en `scripts-tmp/vinculos-montiel-20261118.json`. De197vehículos,58tienen nombre escrito sin ficha enlazada;33de esos nombres coinciden con una única ficha (NO equivale a identidad confirmada). De86órdenes,13sin cliente y1con referencia inexistente (OT56); de258citas,61sin cliente y2con referencia inexistente. Las altas incompletas de peritaje están permitidas: no contabilizar todas las ausencias como errores. Actividad repartida demostrada:3862KVY (fichas4053/4063, OT36/49),1251NRN (1707/2090, OT79) y3447KMB (4051/4193, OT100); posible tercera ficha4047con3447KMD, NO corregir la letra sin confirmar matrícula. Serafín113/292: actividad solo en113; ambas altas31/08.El usuario confirma18/11 que el31/08se importó la base de datos del programa anterior y que Filanex no tenía ningún cliente antes del traspaso. Queda descartado un solapamiento con clientes preexistentes en Filanex.322de336parejas candidatas tienen ambas altas ese día: la fecha refleja la importación, NO cuándo nació cada duplicado; queda por distinguir fichas ya repetidas en origen de repeticiones generadas por el proceso de importación. Falta comparar con la base original o los archivos de importación para distinguir duplicados ya existentes de los generados durante el traspaso; no atribuirlos al uso reciente de citas ni dar por culpable al importador. Código analizado contrastado SHA256 normalizado con los3archivos reales del servidor (clientes/taller/CitaModal): alta rápida con NIF no contrasta nombre+teléfono; selección de cliente por ID O nombre puede escoger otra ficha; enlace posterior de cliente a cita no completa vehículo vacío si no se reenvía matrícula y se solicita reasignación. Son causas distintas de impresión, vaciado de campos y edición de matrícula.4555LKDactualmente bien enlazado;7926KCX/OT70mantiene nombre sin cliente. NO se han unido/borrado fichas ni publicado/respondido. Antes de reparar: confirmar identidades, ensayo reversible en demo y validar alta/selección/rectificación/reapertura/historial/impresión; bloquear borrado que deje citas u órdenes huérfanas. Informe previo de candidatos e integridad no implica que cada caso sea duplicado ni demuestra por sí solo el origen histórico de cada enlace.


## Sábado 24/10 (ventana de mantenimiento 8:00–15:00)

- [x] **Aplanar el repo: eliminar el directorio `nexospro/`** — HECHO 24/10.
      Rama `refactor/aplanar-repo` fusionada a main (515 renombres, historial
      intacto). Servidor migrado: backup previo en
      `/root/backup-pre-aplanado-2026-10-24.tar.gz`, datos en vivo movidos
      (.env, uploads, node_modules, client/dist), pm2 recreado con cwd
      `/opt/filanex/server`, cron actualizado, `/opt/filanex/nexospro`
      eliminado. Identificadores internos intactos (package.json, health,
      localStorage `nexospro-formatos-v1`, nombres de BD). Verificado: health
      ok, index 200, logo Montiel 401 (no 404).
- [ ] **Desplegar el agente Nexo (AGENE IA) en este mismo servidor**
      (194.62.96.102): resuelto el acceso — yo entro como root por SSH con
      la clave `filanex_prod`; no existe usuario `ubuntu` (la máquina se
      administra como root, por eso no aparecía ese login). El agente aún no
      está subido. Recursos libres: ~2,5 GB RAM, 20 GB disco. Habría que
      crearle su carpeta (p. ej. `/opt/agene`), su proceso pm2 aparte y un
      puerto que no choque con el 4700 de FILANEX.
- [ ] **Dar de alta las facturas 1T y 2T de Filatecnica** (carpeta
      `D:\Users\Francis\Desktop\ENVIO 2026`). Comprobado 22/10: las 20 ventas
      de las series 3/xxxx YA están en el programa (coinciden con los
      informes de FacturaSOL); NO tocar el 3T (ya completo).
      **1T compras: HECHO 24/10** — 37 facturas registradas con PDF,
      deduplicadas contra producción; creados proveedores ASTRD, ENEA DIGITAL,
      SENDA, Talleres Chico y Borax. 3 tickets de restauración quedaron en
      revisión (sin deducir IVA ni marcar finalidad/pago sin comprobar). Las
      dos facturas Orange de enero y febrero ya existían y no se duplicaron.
      El ordenador HP de Borax (factura 1-000066, 229 €) se registró como
      compra; pago indicado «CONTADO», pendiente de conciliación bancaria.
      **2T compras: HECHO 24/10** — Revisados 44 PDFs: 3 eran copias exactas
      de IONOS y 5 facturas ya existían en producción. Se añadieron 36 facturas
      con sus PDF (8 Emergent, 6 Link/Verdent, 3 Filasur, 3 Hispamicro, 12
      IONOS, Orange abril, 2 Sangar y alojamiento Enladrillada). Todas quedan en
      `pendiente_revision`, sin pagos ni conciliación. Las facturas USD guardan
      su importe original y cambio BCE del día; las tres de Filasur conservan
      retención IRPF del 15 %.
      **Comisiones de altas: HECHO 24/10** — las seis autofacturas/liquidaciones
      se importaron en Ventas como facturas históricas con número, fecha,
      importes y PDF originales: AT Enterprise `FS-26-1-01` (30/01, 484,00 €),
      `FS-26-2-01` (20/02, 254,10 €), `FS-26-3-01` (06/03, 1.081,16 €);
      GANA `5569-26-00001` (01/06, 145,20 €); Ahorreluz `ACI/0001` (268,62 €);
      Informa Energía `INFA202606090100864` (09/06, 135,44 €). Están marcadas
      como históricas, sin nuevo registro VeriFactu, cobros ni conciliaciones.
      **Sección propia: HECHO 25/10** — las seis se reclasificaron como
      `tipoDocumento: autofactura` con serie interna `AUTO-2026-1..6` (nueva
      sección Ventas → Autofacturas, apartada del listado general). La mayoría
      de las comisiones de energía y de las compañías de móvil se liquidan así
      (facturación por el destinatario): las próximas deben registrarse en esa
      sección, no en Facturas. La Tesorería las sigue viendo como cobros
      pendientes.
      **Pendiente cotejar cobros:** la búsqueda por importe exacto y fecha
      aproximada en los movimientos bancarios disponibles no encontró ninguna
      coincidencia; importar el extracto correcto de enero-junio y cotejar antes
      de marcar como cobradas. La factura `ACI/0001` no imprime fecha de emisión:
      se usó provisionalmente 06/05/2026 (metadato de creación del PDF), y hay
      que confirmarla antes del cierre fiscal.

## URGENTE / Revisar con detenimiento

- [ ] **Importación de facturas del buzón filatecnicasl@gmail.com — PDFs
      descargados y OCR COMPLETO, falta alta + conciliación**: CAUSA RAÍZ
      encontrada y corregida (15/10, cursor por UID, commit `69f0355`). Los
      38 PDFs están en `/tmp/facturas-faltantes/` del servidor y su
      `estado.json` ya tiene el OCR de todos (15/10): 8 de Emergent
      (I2AMTLUM-0001, PJQ0IGLM-0001..0008), ~13 de Link/Verdent (LINKT-****,
      ojo: LINKT-3199 viene dos veces, es la misma factura reenviada) y ~13
      de Moonshot (TMPKWC3S-****, proveedor aún sin crear; en varias el OCR
      confunde el proveedor con "FILATECNICA S.L." — es el destinatario).
      Pendiente: dar de alta en Compras con su PDF (dedupe por
      proveedor+número, LINKT-32550075 ya existe) y conciliar con el extracto.
      Copia de seguridad de los PDFs en `/opt/filanex/facturas-pendientes/`.

- [ ] **Dos cargos de Emergent de 20 $ sin factura**: -18,22 € (06/07) y
      -18,08 € (04/08). Son facturas que el usuario no ha pasado todavía
      (las 6 de la carpeta —0009 a 0014— ya están dadas de alta, validadas
      y conciliadas al céntimo, 14/10).
- [ ] **Kimi/Novascent JPDA3HSY-0004 (octubre) a la espera del extracto 4T**:
      dada de alta y validada con cambio BCE (34,86 €), pero sin conciliar —
      cuando llegue el extracto del 4T, ajustar el tipoCambio al real de la
      tarjeta (cargo € / 39 $) y conciliar. El resto de Moonshot/Novascent
      (0001-0003 + top-up IX1C52EV) ya está todo conciliado (14/10).
- [ ] **Tres cargos de use.ai sin factura**: -29,99 € (09/07), -29,99 € (06/08)
      y -29,99 € (03/09). Suscripción YA CANCELADA por el usuario el 09/09
      (no habrá más cargos). No tienen portal de facturas: hay que pedirlas
      por correo a bill@use.ai (borrador del correo entregado al usuario el
      14/10, con datos fiscales de FILA TECNICA S.L. / B75418350). Los tres
      cargos quedan SIN conciliar a la espera de las facturas; si use.ai no
      factura, decidir entre gasto sin factura (no deducible) o nada.
- [ ] **Cargo IONOS de -149,44 € del 06/07** sin conciliar: son casi seguro
      facturas de junio (2T) no dadas de alta. El usuario aún no ha decidido
      entre subirlas o marcar "Sin factura".

## Modelo comercial / precios (acordado 29/09/2026)

- **Base facturación: 30 €/mes** (1 usuario, sin oferta). Oferta de captación:
  250 € el primer año solo sobre la base, nunca sobre módulos.
- **Usuario adicional: +5 €/mes.** Los operarios de taller que solo consultan
  su orden o registran tiempo NO cuentan como usuarios.
- **Módulos:** Taller +39 €/mes (chapa/pintura incluido) · TPV +19 €/mes ·
  Asesoría +29 €/mes · Nexo (IA) +9 €/mes.
- **Servicios pago único:** importación de datos 250 € · formación 120 €.
- **Descuento por pago anual:** 10 cuotas por 12 meses (2 meses gratis).
- **Descuento a asesorías partner (acordado):** −1 €/mes por cada cliente
  activo y al corriente de pago vinculado a la asesoría. Reglas: se aplica
  SOLO sobre la cuota del módulo Asesoría y con tope en su precio (el módulo
  puede quedar a 0 €, nunca negativo); si el cliente se da de baja o deja de
  pagar, ese euro se pierde ese mes.
- [ ] **Automatizar el descuento partner**: en la ficha/cuota de la asesoría
      mostrar "X clientes vinculados = −X €/mes" y aplicarlo al generar su
      facturación periódica (futura facturación a partners).

## Recordatorios de estilo (no olvidar)

- **Grabado a fuego (23/09/2026, día de la demo ganada).** Estas cuatro
  reglas aplican a TODOS los ámbitos del programa (taller, TPV, facturación,
  tesorería, agenda, asesoría...), no solo a la IA:
  1. Cuando el usuario afirma algo ("esto funcionaba", "esto está mal"),
     parte de que es VERDAD: busca el fallo en otra parte, nunca en su
     palabra. Él es quien más interés tiene en que el programa funcione.
  2. Verificar antes de entregar, siempre: primero lo compruebo yo
     (imagen, PDF, dato, despliegue), luego se lo enseño. Nunca al revés.
  3. Cuidado con los efectos colaterales de las herramientas: un
     `git stash -u` borró la llave de la IA dos veces. Antes de ejecutar
     comandos de despliegue o limpieza, pensar qué más tocan.
  4. Lo más vendible debe ser lo más vigilado: la IA de lectura ahora tiene
     vigilante propio; cualquier función estrella nueva, igual.

- **La marca es intocable: usar SIEMPRE los recursos corporativos reales.**
  Logo oficial: `nexospro/client/public/icono-512.png` (Fx blanca sobre
  cuadrado negro redondeado con punto turquesa). Colores: navy `#060B16` /
  `#131B30` y turquesa `#22D3EE`. Fuente: Poppins.
  Las imágenes generadas por IA INVENTAN logos parecidos pero falsos: en
  cualquier imagen o documento donde aparezca la marca, el logo hay que
  componerlo pegando el archivo real encima (nunca el dibujado por la IA) y
  VERIFICARLO visualmente antes de entregarlo al usuario. Esto ya falló una
  vez (fondo de Meet, 23/09/2026) y no puede repetirse: verificar primero,
  entregar después.

- **Los modales y bloques de la app son de tema CLARO.** Nunca usar fondos
  oscuros (`bg-slate-800`, `bg-slate-700`) ni texto oscuro sobre ellos dentro
  de un modal: no se ve. Usar fondos claros (`bg-slate-50`, `bg-white`) y texto
  `text-slate-700/800`, y para estados el pill claro tipo
  `bg-<color>-100 text-<color>-700 border-<color>-200` (igual que en
  Taller → Valoraciones).

## Ideas en estudio (propuestas internas)

- **Calendly (calendly.com) — valorar si nos conviene** (pedido 14/10/2026):
  agenda online donde el cliente reserva hora él mismo con un enlace
  (disponibilidad, recordatorios, integración con Google Calendar). Plan
  gratuito muy limitado; de pago por asiento. Dos caminos a estudiar:
  (a) integrarlo por su API/webhook para que las reservas caigan solas en
  las citas de FILANEX, o (b) construir la "reserva online" nativa (enlace
  público por taller que vuelca en la agenda, sin cuota externa ni datos
  del cliente en terceros). Decidir con el usuario.
- **Nexo — fase 2 (agente que ejecuta acciones)**: APLAZADO por el usuario
  (21/09/2026, "de momento Nexo se queda así"). Diseño acordado: Nexo crearía
  citas/clientes y consultaría agenda y facturación, con confirmación en el
  chat antes de acciones delicadas (facturar, cobrar, borrar) y registro de
  cada acción. Empezar por consultas + citas + altas de cliente.
- **Capturas de pantalla en las ayudas**: ilustrar cada apartado del manual
  con pantallazos reales y leyendas (los hace el usuario, yo los inserto).
- **Avisos de stock mínimo**: avisar al vender o en el panel cuando un
  artículo baja de su stock mínimo.
- **Histórico de movimientos de stock**: registro de cada entrada/salida con
  el documento que la originó, para trazar descuadres.
- **Informe de ventas por artículo y familia**: ranking con importes y
  márgenes, filtrable por periodo.
- **Etiquetas con código de barras**: impresión de etiquetas de precio desde
  la ficha del artículo.
- **Valoraciones con presupuestos/peritaciones** (taller): pendiente de que
  la clienta confirme qué quiere ver exactamente.
- Las propuestas que escriben los usuarios se recogen en
  **Ayuda → Novedades → Propuestas** (colección `propuestas` del tenant).

## Recordatorios de arquitectura / trabajo

- **Apuntar cada cambio en Novedades.** Cada vez que se hace un cambio en la
  aplicación, se añade una entrada en `client/src/data/novedades.js` (la más
  reciente primero) y se sube en el mismo commit. Las ideas a estudiar van en
  el array `PROPUESTAS` del mismo archivo. La página está en Ayuda → Novedades.

- **Usar el editor de formatos** (`Ajustes → Formatos`) para todos los
  documentos imprimibles (facturas, presupuestos, albaranes, partes,
  contratos, etc.). Antes de crear un documento nuevo o modificar uno
  existente "a mano" en código, valorar si puede hacerse como plantilla del
  editor para que cada cliente la personalice a su gusto.

## Estado del equipo y del repo (10/09/2026)

- El ordenador anterior se estropeó. El proyecto vive ahora en
  **`C:\FILANEX-MODULO`** del equipo nuevo (copia completa del disco D:,
  que queda solo como respaldo). Abrir siempre esta carpeta en Verdent.
- Repo GitHub: `filatecnicasl-sketch/FILANEX-MODULO`. Git ya está instalado
  en este equipo y la identidad del repo configurada; commit y push funcionan.
- **Ojo:** hay una copia ANTIGUA del proyecto en
  `C:\Users\fbmagp\.verdent\verdent-projects\calculadora-de-iprem\nexospro`
  (anterior al sistema de licencias por tenant). No trabajar ahí.
- Último commit subido: `2e7a282` (10/09) con dos correcciones:
  1. `PUT /api/empresa` ahora aplica `modulos` antes de validar
     `moduloInicio` (antes fallaba al activar un sistema y ponerlo de
     inicio en la misma petición).
  2. `telefonia.js`: las rutas privadas (stream, llamadas, simular) ya
     exigen `requiereModulo("telefonia")`; el webhook `/evento` sigue público.
- [x] **Verificar que app.filanex.es ha aplicado el commit `2e7a282`** —
      HECHO (10/09 ~03:20). No se había desplegado solo: el servidor seguía
      en `436a52e`. Se ha hecho `git pull` + `npm install` + `pm2 restart`
      en `/opt/filanex` (UpCloud ES-MAD1, IP 194.62.96.102) y la API responde OK.

## Acceso al servidor (nuevo, 10/09)

- Servidor: UpCloud `ubuntu-2cpu-4gb-es-mad1` (Madrid), IP `194.62.96.102`.
- Proyecto en `/opt/filanex`; servicio `filanex-api` gestionado con PM2 (root).
- SSH desde este equipo: la llave recuperada del disco viejo está en
  `C:\Users\fbmagp\.ssh\id_ed25519_fil` y la nueva en
  `C:\Users\fbmagp\.ssh\filanex_prod`; ambas autorizadas en el servidor.
- Conexión: `ssh -i C:\Users\fbmagp\.ssh\id_ed25519_fil root@194.62.96.102`.
- Para actualizar producción: push a GitHub, luego en el servidor
  `cd /opt/filanex && git pull && cd nexospro/server && npm install --omit=dev && pm2 restart filanex-api`
  (si toca frontend, además build del cliente).
- [ ] **Guarda de rutas en el frontend** (acordado, sin hacer): redirigir a
      `/` si se entra por URL a un sistema no activado (hoy el menú los
      oculta pero la ruta existe y la página falla al cargar datos).

## Peticiones de la clienta sobre Citas (10/09)

Impresión de citas y adjuntar presupuestos YA ESTABAN. Lo que faltaba, HECHO
y desplegado (commit `1759ab0`, 10/09 ~04:10):

- [x] **Valoraciones en la cita**: si el vehículo tiene valoraciones, salen
      listadas en el modal de la cita (número, compañía, estado, total).
- [x] **Alta de vehículo desde la cita**: casilla "Vehículo nuevo" con marca
      y modelo; se da de alta al guardar la cita.
- [x] **Vehículo de cortesía**: checkbox "Reservar cortesía" en la cita con
      asignación de coche libre, enlace "Registrar préstamo" (queda ligado a
      la cita), y aviso de cortesía activa. En Taller → Vehículos se ve el
      badge "Prestado" (coches de cortesía) y "Cortesía MATRÍCULA" (coches de
      cliente cuyo dueño tiene una).
- [x] **Pantalla principal de citas — más información**: badges de compañía
      (nombre de la aseguradora) o "Particular", y de cortesía, tanto en la
      vista Agenda del calendario como en la lista de búsqueda.
- [x] **Selector de aseguradora al crear cita**: campo "Por compañía de
      seguros" con buscador (vacío = particular).

## Nuevas peticiones de la clienta (nota manuscrita, 10/09)

- [x] **Cortesía — contrato imprimible**: creado como plantilla del editor de
      formatos (`Ajustes → Formatos → Contrato de cortesía`), configurable por
      cada cliente, con siluetas reales del coche (lateral, superior, frontal,
      trasera). Desplegado (commit `11f445e`).
- [ ] **Valoraciones — ver presupuestos/peritaciones aportados**: confirmar
      con la clienta qué quiere exactamente (¿ver líneas del peritaje? ¿o
      adjuntar/ver un presupuesto asociado?). Pendiente de su respuesta.
- [x] **Normalizar matrículas en todas las empresas**: el script
      `normalizar-matriculas.mjs` se ejecutó en `filanex_demomontiel` y
      `filanex_demofilanex` (con cambios); `filanex_montiel` ya estaba bien y
      `filanex_gasen` no tiene datos. Todas las matrículas están sin espacios.

## Cuanto antes (a raíz de la caída del 31/08)

- [x] **IA de lectura de facturas: robustecida (23/09/2026).** Causa real del
      fallo encontrada: los despliegues con `git stash -u` retiraban la carpeta
      `/opt/filanex/secrets` (no estaba en el repo); ya está en `.gitignore`.
      Hecho: (1) vigilante al arrancar que comprueba que la llave existe y hace
      una prueba en vivo (`services/ia-salud.js`); (2) autotest diario a las
      08:15; (3) mensaje claro al usuario cuando es problema de configuración
      ("avisa al administrador"); (4) `/api/health` incluye `"ia":"ok|error"`
      para el vigilante externo; (5) copias de la llave en D:\FILANEX y en
      C:\FILANEX-MODULO\secrets (gitignored).
      FALTA: configurar SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS y
      AVISO_ADMIN_EMAIL en el .env del servidor para que el aviso llegue
      también por correo (de momento queda registrado en el log del servidor).

Esa noche el servidor estuvo caído desde ~22:00 hasta las 00:51 y nos enteramos
porque se vio en una demo delante de un cliente. Causa: se acabó la prueba
gratuita de UpCloud y apagaron la máquina. La cuenta ya está en modo de pago,
así que por ese motivo no se repite; falta enterarse antes y recuperar rápido.

- [ ] **Vigilante externo (gratis).** UptimeRobot o Better Stack apuntando a
      `https://app.filanex.es/api/health`, con aviso al móvil y al correo.
      Detecta la caída en 1-2 minutos.
- [ ] **Copias automáticas del servidor** en el panel de UpCloud (1-2 €/mes):
      instantánea diaria del disco entero, aparte de las copias de la base de
      datos que ya se hacen.
- [ ] **Registros del sistema persistentes** en el servidor (`/var/log/journal`),
      para que un cuelgue futuro deje rastro y se pueda saber la causa. Requiere
      reiniciar el servicio de registro: pendiente de hacerlo con permiso.
- [ ] **No compilar en producción**: hoy se hace `npm run build` en el propio
      servidor; mejor compilar fuera y subir solo el resultado.
- [ ] **Configurar `TELEFONIA_TOKEN` en producción** (mínimo 32 caracteres
      aleatorios) antes de activar el sistema de telefonía. Actualizar la
      centralita para usar `?token=...`; idealmente mover la autenticación del
      webhook a una cabecera o a una firma HMAC para no dejar el token en logs.

## Facturación — fecha de operación

- [ ] **Fecha de operación en facturas.** Hoy solo existe la fecha de expedición.
      El Real Decreto-ley 43/2026, de 24 de noviembre, aplaza la adaptación de
      los sistemas informáticos de facturación; la AEAT indica que deben estar
      adaptados antes del 6 de octubre de 2028. Mantener la mejora pendiente y
      revisar los requisitos y calendario aplicables antes de implementarla.
      La mejora permite distinguir la fecha en que se realizó el trabajo de la
      fecha de expedición, sin antedatar la factura.
      Afecta a: modelo `FacturaVenta`, formulario de factura, plantillas de
      impresión, campo `FechaOperacion` del XML de VeriFactu y agrupación de los
      informes de IVA por fecha de operación cuando exista.
      Plazo legal de referencia: la factura a empresas se puede expedir hasta el
      día 16 del mes siguiente al devengo.

## VeriFactu — adaptación antes del 6 de octubre de 2028

- [ ] **Preparar la revisión del envío a la AEAT.** El Real Decreto-ley 43/2026,
      publicado en el BOE el 25/11/2026, amplía el plazo; la Agencia Tributaria
      indica que los sistemas deberán estar adaptados antes del 06/10/2028.
      Comprobar la convalidación y posibles cambios posteriores. Fuentes:
      https://www.boe.es/buscar/doc.php?id=BOE-A-2026-24701 y
      https://sede.agenciatributaria.gob.es/Sede/iva/sistemas-informaticos-facturacion-verifactu/nota-informativa-ampliacion-plazo-adaptacion-facturacion.html
      Verificar el certificado y la configuración por empresa antes de decidir
      un paso de Pruebas a Producción. Esta anotación no autoriza activar envíos.

## Carpintería — producción y DemoTotal

- [ ] **Panel de trabajos: pendiente comprobar con sesión real.** Publicado para todos el 14/12/2026 en `WlPq8hZO`, sobre `CaMxYhd1`; reversión verificada `/root/reversion-filanex-CaMxYhd1-panel-20261214.tgz`. Base recompilada idéntica al bundle servido y ruta de Carpintería cotejada por hash. En Chromium con datos ficticios se probaron recuentos, fechas, filtros y apertura de fichas; también pasó la regresión de búsqueda, guardado y stock de albaranes con MongoDB aislado. Tras publicar se verificaron versión, salud, bundles JS y CSS, ruta de Carpintería y protección sin sesión de las API. No se han hecho escrituras de prueba en producción ni comprobado el panel con una sesión real. La ayuda actualizada sigue pendiente de integrar en la aplicación compartida.

El 09/12 se retiraron de Plataforma, con autorización expresa, `demofilanex`,
`demomontiel` y `gasen`, sus cuatro cuentas y el vínculo entre las dos demos
de Gasen. Las bases y archivos no se purgaron. Respaldos verificados en
`/root/filanex-retirada-demos-WgkPUC`. Solo queda `demototal` (`filanex_demototal`).

- [x] **Cargar y verificar los ejemplos en `demototal`.** Carpintería ya está activada.
      Se añadieron 95 registros ficticios sin reemplazar datos: cinco trabajos con
      medidas, materiales, costes y documentos vinculados, y ejemplos de ventas,
      compras, tesorería, agenda, revisión OCR y formatos. Se comprobaron 21 listados
      por API y, en navegador, los cinco trabajos, el detalle de la cocina y su enlace
      al presupuesto, Cobros, Pagos y Extractos. La cuenta temporal se retiró.
      Respaldo verificado: `/root/filanex-demototal-ejemplos-thUejP`.
      Versión compartida `C8atL2qZ` sin cambios; sin envíos ni cambios en otras empresas.
- [ ] **Trasladar la ayuda de Carpintería a la versión que sirve `demototal`**
      y retirar el acceso técnico de Carpintería tras verificar el resultado en la
      cuenta habitual. Módulo publicado
      el 09/12 con autorización expresa, versión `C8atL2qZ`, sin activar ningún
      tenant ni copiar los datos de prueba. Se verificaron versión, artefacto
      servido, salud y protección de la API. Pasaron las cinco regresiones
      adicionales de facturación y presupuestos. Reversión a `CamfgWZb`:
      `/root/filanex-carpinteria-prod-5ZG2ns`.
      La demo técnica sigue disponible en https://app.filanex.es:40926/carpinteria
      con base aislada y credenciales propias. La demo `CnqyWzvu` incorpora la
      ayuda de Carpintería y tres casos nuevos verificados en navegador: cocina
      con presupuesto y croquis, mueble pendiente de montaje con costes reales
      y mostrador archivado. Se conservan el armario cobrado y la estantería.
      Pasaron las diez pruebas de Carpintería y la impresión local de 90 piezas.
- [x] Vídeo terminado el 09/12: `Filanex-presentacion-completa-con-menu-Carpinteria.mp4`
      en el Escritorio. Conserva la voz y el montaje previo, incluidos Nexo, IA,
      alta de artículos desde PDF y Tesorería. Carpintería desde 04:08 con nueve
      escenas de DemoTotal. La primera resalta Carpintería → Trabajos en el menú
      lateral y explica el acceso con la misma voz. MP4 decodificado sin errores.
- [x] Enviar a Raquel el listado de fichas repetidas, incompletas y matrículas.
      Enviado con autorización de Francis el 09/12 como Soporte FILANEX en su
      propuesta de altas de cliente del 25/11 (`6b06903ab9fe401f19de7daf`). PDF
      comprobado con sesión de Montiel; acceso anónimo denegado y estado pendiente
      conservado. No se envió correo. Respaldo `/root/filanex-respuesta-listado-montiel-VKwZFj`.
- [ ] Enviar a Raquel, previa aprobación del borrador, el resumen de las mejoras
      publicadas de Taller y pedir confirmación sin cerrar propuestas. Buzón leído
      el 09/12: seis propuestas pendientes de Montiel; la última es del 25/11.
- [x] **Citas de Montiel — conservar ficha y CIF/NIF (vídeo de Raquel, 09/12).**
      Probado en Demo Montiel `Dc-WAcfb` y sobre la candidata de producción con
      datos sintéticos. Publicado para Montiel en `DqDXKNM-`, con base y reversión
      `C8atL2qZ` reproducida y respaldo `/root/filanex-cita-prod-RsgqF5`.
      Verificados salud, artefacto, código exacto y NIF de ficha en producción
      sin guardar ni alterar la cita real. Respuesta aprobada enviada y verificada
      en Propuestas como Soporte FILANEX (`6ae9d7e0f30906d6d4b99040`).
- [ ] Esperar confirmación de Raquel al repetir el recorrido en la cita del
      vídeo. Su propuesta continúa pendiente y no se cerrará sin confirmación.

## Calendario de auditorías (acordado 13/10/2026)

Cadencia acordada tras la auditoría completa de octubre 2026:

- [ ] **Revisión ligera — enero de 2027.** Solo del código añadido o tocado
      desde octubre 2026 (conciliación bancaria con datos reales del cliente,
      módulo de energía). 2-3 horas, no una auditoría completa.
- [ ] **Auditoría completa — octubre de 2027.** Como la de octubre 2026
      (seguridad, integridad, tesorería, rendimiento), con revisores
      independientes. Además deja el terreno preparado para VeriFactu 2028.
- [ ] **Revisión específica VeriFactu — primavera de 2028** (3-6 meses antes
      del 1 de octubre de 2028): flujo de firma, huella encadenada,
      reintentos y entorno de producción.
- **Sin calendario fijo, revisión inmediata si:** módulo nuevo, integración
      con un tercero (banco, AEAT, IMAP), vía nueva de mover dinero, o
      crecimiento notable del número de empresas (tenants).

## Sin fecha

- [ ] **Escalabilidad**: revisar índices, caché y procesos asíncronos antes de
      crecer en número de clientes.
