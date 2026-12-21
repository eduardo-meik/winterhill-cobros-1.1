import { friendlyError } from '../friendlyError';

describe('friendlyError', () => {
  it('traduce y explica errores de autenticación en inglés', () => {
    expect(friendlyError(new Error('Invalid login credentials'))).toBe('Correo o contraseña incorrectos. Verifique sus datos e intente nuevamente.');
    expect(friendlyError('Email not confirmed')).toContain('Debe confirmar su correo electrónico');
    expect(friendlyError('JWT expired')).toContain('Vuelva a iniciar sesión');
    expect(friendlyError('User already registered')).toContain('Ya existe una cuenta');
  });

  it('traduce errores de conexión, permisos y datos', () => {
    expect(friendlyError(new TypeError('Failed to fetch'))).toContain('Verifique su conexión a internet');
    expect(friendlyError({ message: 'permission denied for table fee' })).toContain('No tiene permisos');
    expect(friendlyError('duplicate key value violates unique constraint')).toContain('El registro ya existe');
    expect(friendlyError('null value in column "run" violates not-null constraint')).toContain('Faltan campos obligatorios');
  });

  it('traduce errores del servicio de correo y del PDF', () => {
    expect(friendlyError('Edge Function returned a non-2xx status code')).toContain('servicio de correo');
    expect(friendlyError("Invalid 'to' email")).toContain('correo del apoderado');
    expect(friendlyError('Email provider not configured. Missing: EMAIL_API_KEY')).toContain('servicio de correo no está disponible');
    expect(friendlyError('Email address not authorized')).toContain('servicio de correo no está disponible');
    expect(friendlyError('Email rate limit exceeded')).toContain('Demasiados intentos');
    expect(friendlyError('Remote PDF service error: 500')).toContain('documento PDF');
  });

  it('traduce los códigos de error de matrícula', () => {
    expect(friendlyError('PLAN_MISSING: enrollment has no approved payment plan')).toContain('plan de pagos aprobado');
    expect(friendlyError('CURSO_FALTANTE: missing course')).toContain('curso de matrícula');
    expect(friendlyError('MISSING_RELATION: student is not linked')).toContain('vincular al estudiante');
    expect(friendlyError('ALUMNO_YA_MATRICULADO: el estudiante X (RUN 1-9) ya tiene la matricula 2027 completada con Y (folio ENR-1)')).toContain('una sola matrícula');
  });

  it('conserva los mensajes que ya están en español', () => {
    expect(friendlyError('La cuota cambió de estado. Actualice la información antes de registrar el pago.')).toBe('La cuota cambió de estado. Actualice la información antes de registrar el pago.');
    expect(friendlyError('No se encontraron datos para el filtro seleccionado')).toBe('No se encontraron datos para el filtro seleccionado');
  });

  it('usa el mensaje de respaldo para errores desconocidos en inglés', () => {
    const fallback = 'No se pudo guardar el pago. Intente nuevamente.';
    expect(friendlyError('Unexpected internal failure XYZ', fallback)).toBe(fallback);
    expect(friendlyError(null, fallback)).toBe(fallback);
    expect(friendlyError('', fallback)).toBe(fallback);
  });
});
