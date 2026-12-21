/**
 * Maps raw Supabase / JS / edge function error messages to clear Spanish messages
 * that explain the problem and what the user can do next.
 */

const PATTERNS: Array<[RegExp, string]> = [
  // Auth
  [/invalid login credentials/i, 'Correo o contraseña incorrectos. Verifique sus datos e intente nuevamente.'],
  [/email not confirmed/i, 'Debe confirmar su correo electrónico antes de iniciar sesión. Revise su bandeja de entrada, incluido el correo no deseado.'],
  [/user already registered|already been registered|email address .* is already/i, 'Ya existe una cuenta con este correo. Inicie sesión o use la opción "Recuperar contraseña".'],
  [/jwt expired|invalid refresh token|refresh token.*not found|auth session missing|session.*expired/i, 'Su sesión expiró. Vuelva a iniciar sesión para continuar.'],
  [/jwt claim is invalid|invalid jwt/i, 'Su sesión no es válida. Vuelva a iniciar sesión para continuar.'],
  [/email rate limit exceeded|over_email_send_rate_limit|over_request_rate_limit|rate limit exceeded|too many requests/i, 'Demasiados intentos en poco tiempo. Espere unos minutos e intente nuevamente.'],
  [/email address not authorized|email_address_not_authorized/i, 'El servicio de correo no está disponible en este momento. Intente nuevamente más tarde o contacte a la administración.'],
  [/invalid '?to'? email|recipient is not a registered guardian|recipient does not belong/i, 'El correo del apoderado no es válido o no está registrado. Revise y actualice el correo en la ficha del apoderado e intente nuevamente.'],
  [/signup is disabled|signups? not allowed/i, 'El registro de nuevas cuentas no está habilitado. Contacte a la administración del colegio.'],
  [/new password should be different|same.*password/i, 'La nueva contraseña debe ser distinta de la actual. Ingrese otra contraseña.'],
  [/password should be at least|password is too short|weak password|password.*characters/i, 'La contraseña no cumple los requisitos. Use al menos 8 caracteres, incluyendo una mayúscula y un número.'],
  [/unable to validate email|invalid email|email address .* is invalid|invalid.*email/i, 'El correo electrónico no es válido. Revise que esté bien escrito (por ejemplo: nombre@dominio.cl).'],
  [/email link is invalid or has expired|otp.*expired|token has expired|invalid token/i, 'El enlace es inválido o expiró. Solicite un nuevo enlace de recuperación e intente nuevamente.'],
  [/user not found/i, 'No se encontró una cuenta asociada a ese correo. Verifique la dirección ingresada o contacte a la administración.'],
  [/provider is not enabled|unsupported provider/i, 'Ese método de inicio de sesión no está habilitado. Use correo y contraseña o contacte a la administración.'],

  // Session / permissions
  [/not authenticated|no auth\.uid|authentication required|invalid stored session|no session|unauthorized/i, 'Su sesión expiró o no es válida. Vuelva a iniciar sesión e intente nuevamente.'],
  [/row.level security|permission denied|rls_denied|not authorized|insufficient privilege/i, 'No tiene permisos para realizar esta acción. Si cree que es un error, contacte a la administración del colegio.'],

  // Constraints / data
  [/duplicate key|unique constraint|already exists/i, 'El registro ya existe. Verifique los datos ingresados e intente nuevamente.'],
  [/violates foreign key|foreign key constraint/i, 'Alguno de los datos relacionados ya no está disponible. Recargue la página y vuelva a intentarlo.'],
  [/violates check constraint|invalid input syntax/i, 'Alguno de los datos ingresados no es válido. Revise los campos marcados e intente nuevamente.'],
  [/not-null constraint|null value/i, 'Faltan campos obligatorios. Complete toda la información requerida e intente nuevamente.'],
  [/value too long/i, 'Uno de los textos ingresados es demasiado largo. Acórtelo e intente nuevamente.'],

  // PostgREST / backend
  [/pgrst116|multiple.*rows returned|no rows returned/i, 'No se encontró la información solicitada. Recargue la página e intente nuevamente.'],
  [/could not find the function|schema cache|does not exist/i, 'El servicio no está disponible en este momento. Contacte a la administración del colegio.'],
  [/statement timeout|request timeout|timed out|timeout/i, 'La operación tardó demasiado. Verifique su conexión e intente nuevamente.'],
  [/failed to fetch|fetch.*failed|networkerror|network request failed|network error|load failed|err_connection|err_network/i, 'No se pudo conectar con el servidor. Verifique su conexión a internet e intente nuevamente.'],
  [/internal server error|bad gateway|service unavailable|gateway timeout/i, 'El servicio presenta problemas temporales. Espere unos minutos e intente nuevamente.'],

  // Edge functions / email
  [/failed to send a request to the edge function|edge function returned a non-2xx|functionshttperror|edge function error/i, 'No se pudo comunicar con el servicio de correo. Verifique su conexión e intente nuevamente.'],
  [/email provider not configured|server configuration error|authorization service unavailable|authentication service unavailable|rate limit service unavailable|error sending .*email/i, 'El servicio de correo no está disponible en este momento. Intente nuevamente más tarde o contacte a la administración.'],
  [/too many attachments|invalid attachment|attachments exceed|request body exceeds|invalid json body|invalid email type|invalid related id|'?subject'? is required|'?html'? is required|'?attachments'? must be an array/i, 'No se pudo preparar el correo. Revise los datos e intente nuevamente; si el problema persiste, contacte a la administración.'],
  [/only pdf attachments are allowed|related record does not belong/i, 'No tiene permisos para enviar este correo con los datos seleccionados. Verifique el destinatario o contacte a la administración.'],

  // PDF service
  [/remote pdf service|pdf service|failed to render pdf|missing html in request body/i, 'No se pudo generar el documento PDF. Intente nuevamente; si el problema continúa, contacte a la administración.'],

  // Enrollment RPC codes
  [/PLAN_MISSING/i, 'Falta el plan de pagos aprobado. La secretaría debe aprobarlo antes de finalizar la matrícula.'],
  [/PLAN_STALE/i, 'El plan de pagos aprobado ya no coincide con la matrícula. La secretaría debe aprobarlo nuevamente.'],
  [/PLAN_INVALID/i, 'El plan de pagos no es válido o está incompleto. Revise las cuotas y vuelva a aprobar el plan.'],
  [/ENROLLMENT_COMPLETED/i, 'Esta matrícula ya está finalizada. Recargue la página para ver su estado actual.'],
  [/NO_STUDENTS/i, 'Debe agregar al menos un estudiante antes de finalizar la matrícula.'],
  [/MISSING_RELATION/i, 'Falta vincular al estudiante con el apoderado. Contacte a secretaría administrativa para corregirlo.'],
  [/DOCUMENTS_MISSING/i, 'Faltan documentos de matrícula para el plan aprobado. Genere nuevamente el contrato y el pagaré antes de finalizar.'],
  [/NOT_READY/i, 'Aún faltan documentos o firmas para finalizar la matrícula. Complete los pasos pendientes e intente nuevamente.'],
  [/CURSO_INVALIDO/i, 'El curso elegido no corresponde al año de matrícula. Revise "Curso para matrícula" en Datos Económicos.'],
  [/CURSO_FALTANTE/i, 'Falta seleccionar el curso de matrícula para uno o más alumnos. Complete "Curso para matrícula" en Datos Económicos.'],
  [/ALUMNO_EGRESADO/i, 'Uno de los alumnos egresó de 4° Medio y no puede matricularse. Revise el estudiante antes de continuar.'],
  [/ALUMNO_YA_MATRICULADO/i, 'Uno de los alumnos ya tiene otra matrícula completada para este año. El alumno debe quedar en una sola matrícula.'],
  [/PARAMETROS_INVALIDOS/i, 'Faltan datos obligatorios para realizar la acción. Recargue la página e intente nuevamente.'],
  [/Solo un administrador puede fusionar/i, 'Solo un administrador puede fusionar apoderados.'],
  [/No puedes fusionar un apoderado consigo mismo/i, 'No puedes fusionar un apoderado consigo mismo.'],
  [/El apoderado (que se conserva|duplicado) ya no existe/i, 'El apoderado ya no existe. Recargue la lista de apoderados e intente nuevamente.'],
  [/encuesta de ingreso \d+; revísalas/i, 'Ambos apoderados tienen encuesta de ingreso del mismo año. Revísalas antes de fusionar.'],
  [/plan aprobado en la misma versión/i, 'Ambas matrículas tienen un plan aprobado en la misma versión. Revísalas antes de fusionar.'],
  [/pertenece a una cuenta de apoderado/i, 'La ficha duplicada está vinculada a una cuenta de apoderado y no se puede fusionar automáticamente.'],
  [/No se pudo eliminar la ficha duplicada/i, 'No se pudo eliminar la ficha duplicada. Intente nuevamente o revise sus registros asociados.'],
];

const SPANISH_HINT = /[áéíóúñ¿¡]/i;
const SPANISH_MESSAGE_START = /^(no se |no hay |ha enviado|el servicio|el correo|el plan|el documento|el tipo|el enlace|el campo|el monto|el curso|la referencia|la cuota|la nueva contraseña|la invitación|los datos|los archivos|uno de los|solo se permiten|invitación|verifique|intente|revise|contacte|complete|faltan|falta|seleccione|actualice|debe seleccionar|esta matrícula|esta cuota|su sesión|ya existe)/i;

/**
 * Translate a raw error message into a clear, user-friendly Spanish string.
 * Messages already written in Spanish are kept as-is.
 * @param error  — Error object, string, or anything with a `.message`
 * @param fallback — fallback message when no pattern matches
 */
export function friendlyError(
  error: unknown,
  fallback = 'No se pudo completar la operación. Intente nuevamente; si el problema persiste, contacte a la administración del colegio.',
): string {
  const raw =
    typeof error === 'string'
      ? error
      : error && typeof error === 'object' && 'message' in error
        ? String((error as { message: unknown }).message)
        : '';

  if (!raw) return fallback;

  for (const [pattern, friendly] of PATTERNS) {
    if (pattern.test(raw)) return friendly;
  }

  if (raw.length <= 300 && (SPANISH_HINT.test(raw) || SPANISH_MESSAGE_START.test(raw.trim()))) {
    return raw;
  }

  return fallback;
}
