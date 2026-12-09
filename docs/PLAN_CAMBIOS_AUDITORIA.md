# Plan escalonado de cambios de auditoría

## Alcance y prioridades

Este plan reúne los riesgos de seguridad, cobros, confiabilidad y búsqueda encontrados en la revisión estática del repositorio. La revisión de buscadores cubrió las pantallas de estudiantes, apoderados, pagos, promoción, reportes, matrícula asistida y repactación.

- **P0 — Crítica:** corregir antes de cualquier nuevo despliegue que afecte producción.
- **P1 — Alta:** cerrar antes del siguiente despliegue funcional.
- **P2 — Media:** agendar después de los bloqueos P0/P1.
- **P3 — Baja:** mejora de mantenibilidad o experiencia, sin bloqueo inmediato.

La Etapa 0 se realizó en modo de solo lectura. El esquema activo difiere de las migraciones locales; no se deben aplicar migraciones históricas a producción sin reconciliar primero ambos historiales.

## Seguimiento de ejecución

### Etapa 0 — Completada

- **Realizado:** el proyecto vinculado lista `password-recovery` y `send-email` como funciones activas, ambas con verificación JWT habilitada. La función `password-recovery` existe en el despliegue aunque no tenga una carpeta homónima en el repositorio; su comportamiento aún no se ha probado.
- **Realizado:** el endpoint `/health` del servicio PDF configurado respondió HTTP 200. Esto no confirma qué versión de código está desplegada ni su configuración de seguridad.
- **Realizado:** con la clave de servicio, la API del proyecto vinculado respondió a una consulta de metadatos; expone las RPC `ensure_profile_for_current_user`, `finalize_enrollment` e `is_staff`, pero no `pg_policies`. Una consulta de prueba solicitó 2.000 ID de cuotas y recibió 1.000 de un total de 6.316, confirmando el límite efectivo para esa consulta. No se registraron los ID.
- **E0-2 completada:** el usuario confirmó que siguen vigentes las aprobaciones manuales de los 15 casos de importe y del caso de cuotas. No se modificaron datos.
- **E0-1 completada con alcance explícito:** el usuario proporcionó resultados de solo lectura de 70 políticas, cuatro definiciones RPC y el historial de migraciones. `ensure_profile_for_current_user` acepta roles privilegiados y `finalize_enrollment` acepta planes del cliente sin comprobar firmas. Las políticas activas permiten al dueño operar sobre su perfil, matrícula y cuotas; verificar privilegios de tabla efectivos antes de concluir qué escrituras adicionales son explotables.
- **Corrección de auditoría:** `is_staff()` activo ya comprueba roles en minúsculas y `admin_full_access` no aparece entre las políticas activas. Ambos puntos siguen requiriendo reconciliación con instalaciones hechas desde las migraciones locales, no una corrección ciega de producción.
- **Deriva de esquema:** por ejemplo, producción registra `20260317142645_fix_finalize_enrollment_curso_id`, mientras el repositorio contiene `20260317000000_fix_finalize_enrollment_curso_id`; además, producción registra migraciones hasta junio de 2026 que no están en `supabase/migrations`. No se verificó la equivalencia del contenido de los archivos históricos.
- **Validación:** comprobaciones de las estructuras y definiciones de los resultados proporcionados, más consultas HTTP de solo lectura. No se hicieron pruebas de explotación ni modificaciones de datos. El código y la configuración efectivos del PDF y de las funciones Edge no se descargaron ni compararon; `/health` y la lista de funciones no los prueban.
- **Rama:** `audit/plan-fixes`, creada desde el HEAD original.

## Etapa 0 — Confirmar el estado y proteger los datos

| ID | Prioridad | Tarea | Criterio de cierre |
|---|---|---|---|
| E0-1 | P0 | Verificar en Supabase las políticas RLS, permisos, funciones activas y migraciones aplicadas. Confirmar también el límite de filas de producción y qué servicios PDF/email están desplegados. | **Completada con límites documentados:** se revisaron las políticas y cuatro funciones compartidas, sus permisos de ejecución para `authenticated`, el historial y la disponibilidad de los endpoints. Pendiente cotejar código/configuración desplegados y privilegios de tablas antes de cambiar seguridad. |
| E0-2 | P0 | Revisar las excepciones del [reporte de discrepancias](../curacion_bd_20260617/reporte_discrepancias_cuotas_amount_2026.md) antes de corregir datos. | **Completada:** el usuario confirmó la vigencia de las validaciones manuales de los 15 casos excluidos de `amount` y el caso excluido de número de cuotas. El reporte registra cero discrepancias pendientes en 234 registros evaluados. |

## Etapa 1 — Cerrar vulnerabilidades críticas

| ID | Prioridad | Tarea | Criterio de cierre |
|---|---|---|---|
| E1-1 | P0 | Evitar que una persona cambie su propio rol mediante `ensure_profile_for_current_user` o actualizando su perfil. Revisar la RPC en [la migración de roles](../supabase/migrations/20260307091216_fix_rls_role_case_mismatch.sql) y la política de perfil en [esta migración](../supabase/migrations/20250514155642_empty_mode.sql). | Un usuario normal no puede asignarse `admin` o `asist`; el alta de roles de staff requiere autorización administrativa. |
| E1-2 | P0 | Hacer que la finalización de matrícula valide firmas y derive los cobros de datos confiables del servidor, no de `payment_plan` o `per_student_plans` modificables por el cliente. La definición activa admite ambos en opciones y la política del apoderado permite modificar su matrícula; por tanto, `enrollments.meta` tampoco es una fuente confiable sin controles adicionales. Revisar [la versión local](../supabase/migrations/20260317000000_fix_finalize_enrollment_curso_id.sql). | Pruebas demuestran que un apoderado no puede alterar los importes ni omitir documentos requeridos. |
| E1-3 | P0 | Autorizar la función de email por rol y operación; restringir destinatarios y contenido, y rechazar la solicitud si falla el rate limit ([función](../supabase/functions/send-email/index.ts)). | Solicitudes no autorizadas o sin control de frecuencia no envían email; los flujos aprobados siguen funcionando. |
| E1-4 | P0 | Proteger el servicio PDF con autenticación, límites de tamaño y concurrencia, y plantillas controladas ([servicio](../pdf-service/index.js), [URL usada por el frontend](../src/services/pdfGenerator.ts)). | El endpoint no acepta llamadas anónimas ni HTML arbitrario sin límites. |
| E1-5 | P0 si el logging remoto está activo | Eliminar el objeto `session` de los metadatos de autenticación persistidos; guardar solo campos no sensibles ([AuthContext](../src/contexts/AuthContext.tsx), [logger](../src/services/logger.ts)). | Los logs remotos no contienen tokens de acceso o renovación. |
| E1-6 | P0 | Revisar los permisos efectivos de `fee`: la política activa `fee_owner_policy` es `ALL` para el dueño y podría permitir alterar o borrar sus cuotas si los privilegios de tabla lo permiten. Restringir escrituras a operaciones autorizadas, sin afectar la lectura del apoderado. | Pruebas con el rol de apoderado demuestran que no puede insertar, alterar ni borrar cuotas por acceso directo; staff conserva las operaciones autorizadas. |

## Etapa 2 — Proteger exactitud y conservación de cobros

| ID | Prioridad | Tarea | Criterio de cierre |
|---|---|---|---|
| E2-1 | P1 | Ajustar el redondeo del plan de pagos para que la última cuota sea el saldo restante ([builder](../src/services/matricula.ts)). | Para importes divisibles y no divisibles, la suma de las cuotas coincide exactamente con el total. |
| E2-2 | P1 | Tratar `due_date` como fecha de calendario sin desplazarla por la zona horaria ([feeService](../src/services/feeService.ts)). | En `America/Santiago`, una cuota no aparece vencida antes de su fecha. |
| E2-3 | P1 | Corregir la paginación de cuotas y de las listas usadas por los buscadores. El hook de pagos pide 2.000 filas mientras la configuración limita las respuestas a 1.000; estudiantes y apoderados también se cargan sin paginar ([pagos](../src/hooks/queries/usePaymentsFeesQuery.js), [estudiantes](../src/hooks/queries/useStudentsQuery.js), [configuración](../supabase/config.toml)). | Pruebas con más de 1.000 registros recuperan todos los resultados sin truncamiento ni duplicados. |
| E2-4 | P1 | Hacer segura la limpieza de cuotas duplicadas antes de crear el índice ([migración](../supabase/migrations/20251115000000_finalize_enrollment_rpc.sql)). | Se preservan filas pagadas y queda una conciliación auditable; no se borran registros financieros solo por ser más nuevos. |
| E2-5 | P1 | Actualizar `enrollment.meta` de forma atómica para evitar sobrescrituras concurrentes ([servicio](../src/services/matricula.ts)). | Dos ediciones simultáneas de claves distintas conservan ambas modificaciones. |

## Etapa 3 — Corregir flujos de búsqueda

### Hallazgos añadidos

| ID | Prioridad | Hallazgo y acción | Criterio de cierre |
|---|---|---|---|
| E3-1 | P1 | **Resultados incompletos:** varias pantallas descargan listas completas y filtran localmente. Con el máximo configurado de 1.000 filas, estudiantes, apoderados y sus selectores pueden no buscar registros posteriores. Paginar o mover filtros al servidor; para listados paginados, mantener la búsqueda en la consulta. | Un registro situado después de la fila 1.000 se encuentra en cada pantalla y selector pertinente. |
| E3-2 | P1 | **Resultados fuera de orden:** las búsquedas asincrónicas de apoderados pueden terminar en un orden distinto al de inicio y reemplazar resultados nuevos por antiguos. En matrícula, el botón de búsqueda también puede duplicar la consulta que ya está programada por debounce ([hook](../src/hooks/matricula/useAssistedMode.js), [matrícula](../src/components/matricula/MatriculaWizard.jsx), [repactación](../src/components/repactacion/RepactacionWizard.jsx)). | Respuestas antiguas se descartan; pulsar “Buscar” no duplica una consulta pendiente y no se puede seleccionar un resultado obsoleto. |
| E3-3 | P2 | **Criterios distintos:** algunos buscadores ignoran acentos y otros no; esto afecta listas, selectores, pagos, promoción y reportes ([estudiantes](../src/components/students/StudentsPage.jsx), [pagos](../src/components/payments/PaymentsPage.jsx), [selectores](../src/components/students/GuardianMultiSelect.jsx)). Unificar normalización de mayúsculas, acentos y formato RUN. | Los casos `Jose/José` y RUN con o sin separadores devuelven resultados consistentes. |
| E3-4 | P2 | **Filtro PostgREST construido con texto libre:** `useAssistedMode` interpola la entrada directamente en `.or(...)`; la búsqueda de repactación elimina algunos caracteres, pero no aplica el mismo tratamiento ([matrícula asistida](../src/hooks/matricula/useAssistedMode.js), [repactación](../src/components/repactacion/RepactacionWizard.jsx)). Usar una construcción segura y consistente; no asumir que es una inyección SQL. | Búsquedas con comas, paréntesis, `%`, `_` o barras invertidas no rompen ni alteran inesperadamente el filtro. |
| E3-5 | P2 | **Límite poco predecible:** la búsqueda de apoderados para repactar devuelve como máximo 10 filas sin orden explícito. Priorizar coincidencias exactas de RUN y definir un orden estable. | El mismo término produce resultados ordenados y un RUN exacto aparece primero. |
| E3-6 | P3 | **Comportamiento visual y accesibilidad duplicados:** las barras de búsqueda de estudiantes y apoderados se parecen, pero tienen indicadores distintos; varios inputs dependen solo del placeholder. Unificar comportamiento y revisar nombres accesibles después de resolver los criterios funcionales. | Los buscadores tienen etiquetas accesibles y un estado de búsqueda coherente. |

### Inventario revisado

- Listas de [estudiantes](../src/components/students/StudentsPage.jsx) y [apoderados](../src/components/guardians/GuardiansPage.jsx): filtros locales con debounce; los datos se cargan antes de filtrar.
- [Pagos](../src/components/payments/PaymentsPage.jsx): búsqueda local por nombre, RUN y número de cuota, combinada con otros filtros.
- Selectores de estudiante/apoderado y [reportes](../src/components/reporting/ReportFilters.jsx): búsquedas locales sobre listas recibidas por sus componentes.
- [Promoción](../src/components/promotion/PromotionTool.jsx): filtro local por nombre, RUN y nivel.
- [Matrícula asistida](../src/hooks/matricula/useAssistedMode.js) y [repactación](../src/components/repactacion/RepactacionWizard.jsx): consultas de apoderados en Supabase, con debounce y un máximo de 10 resultados.

No se encontró un buscador único de toda la aplicación; son flujos separados con criterios y normalización distintos.

## Etapa 4 — Fiabilidad del producto y de los despliegues

| ID | Prioridad | Tarea | Criterio de cierre |
|---|---|---|---|
| E4-1 | P1 | Reconciliar la comparación de roles del historial local con la función activa: `is_staff` en producción ya usa minúsculas, pero [la migración local](../supabase/migrations/20251115000001_staff_intake_rpcs.sql) usa mayúsculas. | Las instalaciones reproducibles y la base activa aceptan los roles válidos y rechazan los demás, con pruebas. |
| E4-2 | P1 | Reconciliar la política recursiva `admin_full_access` de [la migración local](../supabase/migrations/20250514155642_empty_mode.sql): no figura en las políticas activas compartidas. | La consulta de perfiles por un admin funciona sin recursión tanto en instalaciones reproducidas como en producción. |
| E4-3 | P1 | Verificar el flujo de recuperación y reconciliar la función desplegada `password-recovery` con el código versionado ([cliente](../src/contexts/AuthContext.tsx), [función local](../supabase/functions/request-password-reset/index.ts)). No cambiar el nombre del endpoint sin verificar compatibilidad. | El flujo completo de recuperación funciona y su implementación desplegada queda identificada y versionada. |
| E4-4 | P1 | Reparar las pruebas existentes antes de usarlas como gate de release. El baseline de auditoría tenía suites y pruebas fallidas, incluyendo configuración de `import.meta`, `dotenv` y errores de React. | `npm test` y `npm run build` terminan correctamente en CI. |

## Etapa 5 — Mejoras no críticas

| ID | Prioridad | Tarea | Criterio de cierre |
|---|---|---|---|
| E5-1 | P2 | Regenerar [`db_schema.md`](../docs/db_schema.md): describe restricciones `UNIQUE` individuales para campos de `fee`, mientras la migración define una clave compuesta por estudiante, año y cuota ([índice](../supabase/migrations/20251115000000_finalize_enrollment_rpc.sql)). | La documentación coincide con el esquema aplicado y explica la clave compuesta. |
| E5-2 | P2 | Reducir las llamadas secuenciales de sugerencia de curso, una RPC por estudiante ([hook](../src/hooks/matricula/useEconomicData.js)). | Una familia con varios estudiantes recibe las mismas sugerencias con menos rondas de red. |

## Puerta de salida

1. No ejecutar cambios de datos hasta completar E0-1 y revisar las excepciones de E0-2.
2. No desplegar cambios de matrícula/cobros hasta cerrar los P0 y probar las reglas de autorización.
3. Antes de cerrar los P1 financieros, probar sumas, zonas horarias, conjuntos mayores a 1.000 filas y concurrencia.
4. Mantener sin cambios automáticos los 15 casos excluidos de importe y el caso excluido de cuotas; el usuario confirmó sus validaciones.
5. No considerar cerrada la revisión de buscadores hasta probar acentos, RUN con separadores, resultados tardíos y datos ubicados después de la primera página.
