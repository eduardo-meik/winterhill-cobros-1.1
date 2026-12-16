import React from 'react';
import { Card, CardContent, CardHeader } from '../../ui/Card';
import { Button } from '../../ui/Button';
import { useAcademicYear } from '../../../contexts/AcademicYearContext';

/**
 * Step 0: Student selection — show associated students + enrolled students.
 *
 * @param {Object} props
 * @param {number} props.year - academic year
 * @param {Function} props.setYear - year setter
 * @param {Array} props.allMyStudents - associated students via student_guardian
 * @param {Array} props.students - currently enrolled students
 * @param {boolean} props.assistedMode - staff assisted mode
 * @param {Object|null} props.guardian - guardian record
 * @param {Function} props.handleAddStudent - add student to enrollment
 * @param {Function} props.handleRemoveStudent - remove student from enrollment
 * @param {Function} props.setStudentModalOpen - open student registration modal
 */
export function StudentSelectionStep({
  year,
  setYear,
  courseCount,
  allMyStudents,
  studentsError,
  students,
  assistedMode,
  guardian,
  handleAddStudent,
  handleRemoveStudent,
  setStudentModalOpen,
}) {
  const { availableYears } = useAcademicYear();
  const currentYear = new Date().getFullYear();
  // Cambiar el año con alumnos cargados crea otra matrícula draft en el año nuevo.
  const yearLocked = students.length > 0;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Seleccionar Alumno y  </h2>
          <div className="flex items-center gap-2">
            <label htmlFor="matricula-year" className="text-sm">Año:</label>
            <select
              id="matricula-year"
              value={year}
              onChange={e => setYear(Number(e.target.value))}
              disabled={yearLocked}
              title={yearLocked ? 'Quita los alumnos para cambiar de año' : undefined}
              className="w-32 px-2 py-1 border rounded disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {availableYears.map(y => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {yearLocked && (
          <p className="mb-3 text-xs text-gray-500">Quita los alumnos de la matrícula para cambiar de año.</p>
        )}
        {year < currentYear && (
          <div className="mb-3 rounded-lg border border-yellow-200 dark:border-yellow-700 bg-yellow-50 dark:bg-yellow-900/30 p-3 text-xs text-yellow-800 dark:text-yellow-200">
            Estás matriculando en {year}, un año histórico. La matrícula quedará registrada en ese año.
          </div>
        )}
        {courseCount === 0 && (
          <div role="alert" className="mb-3 rounded-lg border border-red-200 dark:border-red-700 bg-red-50 dark:bg-red-900/30 p-3 text-xs text-red-800 dark:text-red-200">
            No hay cursos creados para {year}. Créalos antes de matricular.
          </div>
        )}
        <div className="grid md:grid-cols-2 gap-6">
          {/* Available students */}
          <div>
            <h3 className="font-medium mb-2 text-sm">Mis Alumnos Asociados</h3>
            {studentsError && (
              <div
                role="alert"
                className="mb-3 rounded-lg border border-red-200 dark:border-red-700 bg-red-50 dark:bg-red-900/30 p-3 text-xs text-red-800 dark:text-red-200"
              >
                {studentsError}
              </div>
            )}
            {assistedMode && !studentsError && allMyStudents.length === 0 && (
              <div className="mb-3 rounded-lg border border-yellow-200 dark:border-yellow-700 bg-yellow-50 dark:bg-yellow-900/30 p-3 text-xs text-yellow-800 dark:text-yellow-200">
                <p className="mb-2">
                  Aún no existen estudiantes vinculados a este apoderado. Regístralos para continuar con la matrícula asistida.
                </p>
                <Button size="xs" variant="outline" onClick={() => setStudentModalOpen(true)} disabled={!guardian?.id}>
                  Registrar estudiante
                </Button>
              </div>
            )}
            <ul className="space-y-1 max-h-72 overflow-auto text-sm">
              {allMyStudents.map(st => {
                const cursoLabel = st.curso_nombre || st.curso || null;
                const subtitleParts = [];
                if (st.run && st.whole_name !== st.run) subtitleParts.push(st.run);
                if (cursoLabel) subtitleParts.push(cursoLabel);
                return (
                  <li key={st.id} className="flex items-center justify-between gap-2 bg-gray-50 dark:bg-dark/40 px-2 py-1 rounded">
                    <div className="flex flex-col flex-1 min-w-0">
                      <span className="font-medium truncate">{st.whole_name || st.run}</span>
                      {subtitleParts.length > 0 && (
                        <span className="text-[11px] text-gray-500 truncate">{subtitleParts.join(' | ')}</span>
                      )}
                      {(st.estado_std || st.run) && (
                        <span className="text-[11px] text-gray-500 truncate">
                          {[st.run ? `RUN ${st.run}` : null, st.estado_std || 'sin matrícula']
                            .filter(Boolean).join(' · ')}
                        </span>
                      )}
                      {st.other_enrollment_id && (
                        <span role="alert" className="text-[11px] font-medium text-red-600 dark:text-red-400">
                          Ya matriculado en {year} con {st.other_guardian_name || 'otro apoderado'}
                          {st.other_enrollment_folio ? ` (folio ${st.other_enrollment_folio})` : ''}
                        </span>
                      )}
                    </div>
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => handleAddStudent(st.id)}
                      disabled={Boolean(st.other_enrollment_id)}
                      title={st.other_enrollment_id ? `Ya tiene matrícula ${year} con otro apoderado` : undefined}
                    >
                      {st.other_enrollment_id ? 'Ya matriculado' : 'Agregar'}
                    </Button>
                  </li>
                );
              })}
              {allMyStudents.length === 0 && !studentsError && (
                <li className="text-gray-500">Sin estudiantes matriculados asociados</li>
              )}
            </ul>
          </div>

          {/* Enrolled students */}
          <div>
            <h3 className="font-medium mb-2 text-sm">Alumnos en la Matrícula</h3>
            <ul className="space-y-1 max-h-72 overflow-auto text-sm">
              {students.map(st => {
                const cursoLabel = st.curso_nombre || st.curso || null;
                const subtitleParts = [];
                if (st.run && st.whole_name !== st.run) subtitleParts.push(st.run);
                if (cursoLabel) subtitleParts.push(cursoLabel);
                return (
                  <li key={st.id} className="flex items-center justify-between gap-2 bg-primary/5 dark:bg-primary/10 px-2 py-1 rounded">
                    <div className="flex flex-col flex-1 min-w-0">
                      <span className="font-medium truncate">{st.whole_name || st.run}</span>
                      {subtitleParts.length > 0 && (
                        <span className="text-[11px] text-gray-600 dark:text-gray-300 truncate">
                          {subtitleParts.join(' | ')}
                        </span>
                      )}
                    </div>
                    <Button variant="destructive" size="xs" onClick={() => handleRemoveStudent(st.id)}>
                      Quitar
                    </Button>
                  </li>
                );
              })}
              {students.length === 0 && <li className="text-gray-500">Aún no agregas alumnos</li>}
            </ul>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
