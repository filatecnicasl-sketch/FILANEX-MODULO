---
name: fiabilidad-desarrollo
description: "Aplicar este skill al corregir errores, atender incidencias o propuestas de clientes, modificar procesos importantes, preparar pruebas o validar cambios antes de publicar software. Incluye fiabilidad, demo aislada, multi-tenant, protección de datos, regresión, impresión, PDF, guardados simultáneos, despliegue y verificación en producción. Proponer medidas seguras con iniciativa y distinguir resultados comprobados de hipótesis y tareas pendientes. Complementar las reglas permanentes del proyecto, sin sustituirlas."
---

# Fiabilidad e iniciativa en el desarrollo

Priorizar la fiabilidad, proteger la información y evitar pérdidas de tiempo al usuario y a sus clientes. Aplicar estas comprobaciones de forma proporcional al riesgo, sin añadir trabajo ajeno al encargo ni prometer ausencia absoluta de fallos.

## 1. Investigar antes de corregir

- Leer las reglas y pendientes del proyecto y localizar el circuito afectado.
- Tomar el relato del cliente como punto de partida. Reproducir el fallo y contrastar su causa con evidencia; no atribuirlo a caché, versión antigua o uso incorrecto sin comprobarlo.
- Ante una incidencia reiterada, revisar también las correcciones y respuestas anteriores. No dar por válido lo que antes se marcó como resuelto.
- Identificar registros, permisos, formatos y pantallas implicados. Separar hechos confirmados, hipótesis y comprobaciones pendientes.

## 2. Proponer un entorno seguro con iniciativa

- Proponer desde el principio una demo aislada para cambios que afecten a datos o procesos importantes, sin esperar a que el usuario lo sugiera.
- Usar un tenant y una base de datos de pruebas separados. No considerar aislado un usuario llamado demo dentro del tenant real.
- Comprobar antes de escribir el tenant, base de datos, rutas de archivos y destinos de integraciones; impedir que las pruebas modifiquen datos o archivos reales.
- Reproducir configuración, permisos y formatos del caso con una copia mínima de datos, anonimizada cuando sea posible y dentro de la autorización disponible.
- No copiar secretos ni habilitar envíos reales de correo, AEAT, pagos, webhooks u otras integraciones. Desactivar también tareas programadas y reintentos con efectos externos en el entorno de pruebas.
- Explicar cualquier aislamiento no comprobado y bloquear las pruebas de escritura hasta resolverlo. No exigir que el usuario prepare por su cuenta el entorno si puede prepararse con las herramientas y permisos disponibles.

## 3. Corregir y verificar el circuito completo

- Corregir la causa raíz con cambios mínimos y coherentes con el proyecto.
- Probar, según el caso: crear, editar, seleccionar y borrar texto, vaciar campos, guardar, cerrar, volver a abrir, buscar, consultar historial e imprimir.
- Comprobar que los datos persisten y que las asociaciones entre entidades se actualizan correctamente.
- Incluir límites relevantes: campos vacíos, textos largos, más líneas de las previstas, errores de conexión, reintentos, guardados simultáneos y conflictos entre sesiones.
- Para impresión, comprobar navegador y PDF, contenido completo, legibilidad, paginación y ausencia de recortes o páginas vacías involuntarias. Usar los formatos del tenant afectado, no solo la plantilla genérica.
- Ejecutar sintaxis, lint, compilación y regresiones aplicables con las herramientas existentes. No tratar un build correcto como prueba del proceso de negocio.
- No vincular, borrar ni reparar registros históricos por coincidencias ambiguas de nombres. Solicitar confirmación de las asociaciones dudosas.
- Actualizar ayuda y conocimiento del asistente cuando cambie el funcionamiento que explican.

## 4. Presentar resultados antes de publicar

- Mostrar un resumen breve que identifique caso probado, entorno, resultado esperado, resultado observado y evidencia disponible.
- Distinguir explícitamente: código corregido, prueba superada, despliegue realizado y confirmación del cliente.
- Indicar pruebas que faltan y límites de la cobertura; no inventar resultados ni presentar una hipótesis como solución definitiva.
- Solicitar autorización antes de publicar o desplegar. No interpretar la autorización para investigar o corregir como autorización para publicar.
- Preparar copia de seguridad y procedimiento de reversión proporcional al cambio antes del despliegue; verificar que la copia terminó correctamente sin exponer secretos.

## 5. Verificar producción y cerrar con trazabilidad

- Tras el despliegue autorizado, comprobar la versión realmente servida, disponibilidad y funcionamiento afectado sin pruebas destructivas sobre datos reales.
- No afirmar que está publicado basándose únicamente en un commit, push o respuesta de salud del servidor.
- En incidencias reiteradas, obtener confirmación de la persona que utiliza el proceso antes de cerrar el caso.
- No responder propuestas ni marcarlas como resueltas sin autorización; distinguir entre informar de una corrección y cerrar una incidencia.
- Registrar acuerdos, comprobaciones pendientes y próximos pasos en los archivos persistentes del proyecto. No depender solo de la memoria de la conversación.

## Aplicación y límites

- Combinar este procedimiento con las reglas permanentes y herramientas específicas del proyecto. No sustituirlas ni eludir autorizaciones.
- Para tareas de solo lectura, no crear entornos ni modificar datos sin necesidad.
- Ante un bloqueo, indicar qué falta y cuál es el siguiente paso seguro; no ocultar la comprobación pendiente ni ampliar unilateralmente el alcance.
- Mantener como reglas permanentes del proyecto las obligaciones que deban aplicarse siempre: disponer de este skill no garantiza su activación automática en todas las conversaciones.
