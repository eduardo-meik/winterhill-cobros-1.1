import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../services/supabase';

const PAGE_SIZE = 1000;

/**
 * Shared React Query hook for students.
 * "Wide" select covers all consumers (StudentSelect, StudentsPage,
 * GuardianDetailsModal, PromotionTool, etc.).
 *
 * The server caps responses (1.000 rows), so it pages until the reported
 * total is reached and fails instead of returning a truncated list.
 *
 * @param {object} [options] - extra useQuery options (enabled, select, etc.)
 */
export function useStudentsQuery(options = {}) {
  return useQuery({
    queryKey: ['students'],
    queryFn: async () => {
      const allStudents = [];
      const seenIds = new Set();
      let total = null;
      let start = 0;

      while (true) {
        const { data, error, count } = await supabase
          .from('students')
          .select(`
            *,
            curso:cursos (
              id, nom_curso, nivel, year_academico
            )
          `, { count: 'exact' })
          .order('apellido_paterno', { ascending: true })
          .order('id', { ascending: true })
          .range(start, start + PAGE_SIZE - 1);

        if (error) throw error;
        if (typeof count !== 'number' || !Array.isArray(data)) {
          throw new Error('No se pudo verificar el total de estudiantes.');
        }
        if (total !== null && count !== total) {
          throw new Error('Los estudiantes cambiaron durante la carga. Intente nuevamente.');
        }
        total = count;

        for (const student of data) {
          if (!student.id || seenIds.has(student.id)) {
            throw new Error('Se detectaron estudiantes duplicados durante la carga. Intente nuevamente.');
          }
          seenIds.add(student.id);
        }
        allStudents.push(...data);

        if (allStudents.length === total) break;
        if (data.length === 0 || allStudents.length > total) {
          throw new Error('La carga de estudiantes está incompleta. Intente nuevamente.');
        }
        start += data.length;
      }

      return allStudents;
    },
    
    ...options,
  });
}
