import { useState, useEffect, useMemo, useRef } from 'react';
import toast from 'react-hot-toast';
import { supabase } from '../../services/supabase';
import { useAcademicYear } from '../../contexts/AcademicYearContext';
import { parseCalendarDate } from '../../services/feeService';
import { friendlyError } from '../../utils/friendlyError';
import { fetchAllPages } from '../../services/fetchAllPages';

const FEE_PAGE_SIZE = 1000;

const buildDefaultFilters = (year) => ({
  status: 'all',
  guardians: [],
  courses: [],
  students: [],
  startDate: '',
  endDate: '',
  month: 'all',
  year: String(year),
});

export function useReportData() {
  const { academicYear } = useAcademicYear();
  const prevYearRef = useRef(academicYear);

  const [filters, setFilters] = useState(() => buildDefaultFilters(academicYear));
  // Filters that produced the loaded `data`; exports and tabs use these instead of the form state.
  const [appliedFilters, setAppliedFilters] = useState(() => buildDefaultFilters(academicYear));
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState([]);
  const [guardians, setGuardians] = useState([]);
  const [courses, setCourses] = useState([]);
  const [students, setStudents] = useState([]);
  const [studentGuardianMap, setStudentGuardianMap] = useState({});
  const [activeTab, setActiveTab] = useState('payments');

  useEffect(() => {
    fetchReferenceData();
    fetchData(buildDefaultFilters(academicYear));
  }, []);

  // Re-fetch when the global academic year changes
  useEffect(() => {
    if (prevYearRef.current !== academicYear) {
      prevYearRef.current = academicYear;
      const updated = { ...filters, year: String(academicYear) };
      setFilters(updated);
      fetchData(updated);
    }
  }, [academicYear]);

  // Memoized filtered data — computed once per data/filters change instead of 8-11× per render
  const filteredData = useMemo(() => {
    const validData = data.filter(payment => payment && payment.student);
    return validData.filter(payment =>
      (appliedFilters.status === 'all' || payment.status === appliedFilters.status) &&
      (!appliedFilters.students.length ||
        (payment.student && appliedFilters.students.some(id => String(payment.student.id) === String(id)))) &&
      (!appliedFilters.courses.length ||
        appliedFilters.courses.includes(payment.student?.curso?.id))
    );
  }, [data, appliedFilters]);

  // MJ-03: Compute debt summary per guardian from fee data.
  // Becas (es_beca) are not debt for the family (client decision), dates are calendar
  // dates, and cancelled fees are skipped.
  const guardianDebtMap = useMemo(() => {
    if (!data.length || !Object.keys(studentGuardianMap).length) return {};
    const map = {};
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    data.forEach(fee => {
      if (fee.status === 'cancelled' || fee.es_beca === true) return;
      const studentId = fee.student_id || fee.student?.id;
      if (!studentId) return;
      const guardianIds = studentGuardianMap[studentId] || [];
      const amt = Number(fee.amount) || 0;
      const dueDate = parseCalendarDate(fee.due_date);
      guardianIds.forEach(gid => {
        if (!map[gid]) map[gid] = { paid: 0, pending: 0, overdue: 0, total: 0 };
        map[gid].total += amt;
        if (fee.status === 'paid') map[gid].paid += amt;
        else if (dueDate && dueDate < today) map[gid].overdue += amt;
        else map[gid].pending += amt;
      });
    });
    return map;
  }, [data, studentGuardianMap]);

  // Keep getFilteredData as a thin wrapper for the export handler (which passes a different dataset)
  const getFilteredData = (dataToFilter) => {
    if (dataToFilter === data) return filteredData; // reuse memo
    const validData = dataToFilter.filter(payment => payment && payment.student);
    return validData.filter(payment =>
      (appliedFilters.status === 'all' || payment.status === appliedFilters.status) &&
      (!appliedFilters.students.length ||
        (payment.student && appliedFilters.students.some(id => String(payment.student.id) === String(id)))) &&
      (!appliedFilters.courses.length ||
        appliedFilters.courses.includes(payment.student?.curso?.id))
    );
  };

  const fetchData = async (currentFilters) => {
    let failed = false;
    try {
      setLoading(true);
      setAppliedFilters(currentFilters);

      if (import.meta.env.DEV) console.log("Fetching data with filters:", JSON.stringify(currentFilters, null, 2));

      // Start building the query
      let query = supabase.from('fee').select(`
        *,
        student:students (
          id,
          first_name,
          apellido_paterno,
          apellido_materno,
          whole_name,
          run,
          curso:cursos (
            id,
            nom_curso,
            nivel
          )
        )
      `, { count: 'exact' }).order('id', { ascending: true });

      // Apply direct filters
      if (currentFilters.status && currentFilters.status !== 'all') {
        query = query.eq('status', currentFilters.status);
      }

      // Year filter at DB level: the academic year, not the calendar year.
      const yearValue = parseInt(currentFilters.year, 10);
      query = query.eq('year_academico', Number.isNaN(yearValue) ? academicYear : yearValue);

      // Date filters
      if (currentFilters.startDate) {
        query = query.gte('due_date', currentFilters.startDate);
      }

      if (currentFilters.endDate) {
        query = query.lte('due_date', currentFilters.endDate);
      }

      // Direct student filter
      if (currentFilters.students && currentFilters.students.length > 0) {
        if (import.meta.env.DEV) console.log("Raw student IDs from filters:", currentFilters.students);

        try {
          const studentIdsAsString = currentFilters.students.map(id => String(id));
          if (import.meta.env.DEV) console.log("Applying student filter to query:", {
            originalIds: currentFilters.students,
            normalizedIds: studentIdsAsString
          });
          query = query.in('student_id', studentIdsAsString);
        } catch (filterError) {
          if (import.meta.env.DEV) console.error("Error normalizing student IDs:", filterError);
        }
      }

      // Execute the base query, paging until every matching fee is loaded.
      // A single request is capped (1.000 rows) and would silently truncate totals.
      const allFees = [];
      const seenIds = new Set();
      let expectedTotal = null;
      let start = 0;
      while (true) {
        const { data: page, error: pageError, count } = await Promise.resolve(
          query.range(start, start + FEE_PAGE_SIZE - 1)
        );
        if (pageError) throw pageError;
        if (typeof count !== 'number' || !Array.isArray(page)) {
          throw new Error('No se pudo verificar el total de aranceles');
        }
        if (expectedTotal !== null && count !== expectedTotal) {
          throw new Error('Los aranceles cambiaron durante la carga');
        }
        expectedTotal = count;
        for (const fee of page) {
          if (!fee.id || seenIds.has(fee.id)) {
            throw new Error('Se detectaron aranceles duplicados durante la carga');
          }
          seenIds.add(fee.id);
        }
        allFees.push(...page);
        if (allFees.length === expectedTotal) break;
        if (page.length === 0 || allFees.length > expectedTotal) {
          throw new Error('La carga de aranceles está incompleta');
        }
        start += page.length;
      }
      const feesData = allFees;

      if (import.meta.env.DEV) console.log(`Initial query returned ${feesData?.length} records`);

      if (currentFilters.students && currentFilters.students.length > 0 && (!feesData || feesData.length === 0)) {
        if (import.meta.env.DEV) console.warn('No records found for selected students! Student IDs:', currentFilters.students);
      }

      if (import.meta.env.DEV && feesData && feesData.length > 0) {
        console.log('Sample fee record structure:', {
          studentId: feesData[0].student?.id,
          feeStudentId: feesData[0].student_id,
        });
      }

      // Apply post-query filters
      let result = [...feesData];

      // Apply month filter if specified (calendar month of the due date)
      if (currentFilters.month && currentFilters.month !== 'all') {
        result = result.filter(fee => {
          const dueDate = parseCalendarDate(fee.due_date);
          if (!dueDate) return false;
          return (dueDate.getMonth() + 1).toString() === currentFilters.month;
        });
      }

      // The academic year is filtered at DB level with `year_academico`. It must not
      // be re-filtered by the calendar year of due_date: a 2027 installment can be
      // due in January 2028 and would disappear from the report.

      // Apply guardian filter
      if (currentFilters.guardians && currentFilters.guardians.length > 0) {
        try {
          if (import.meta.env.DEV) console.log("Filtering by guardians:", currentFilters.guardians);

          let guardianStudents;
          try {
            guardianStudents = await fetchAllPages(
              () => supabase
                .from('student_guardian')
                .select('student_id, guardian_id', { count: 'exact' })
                .in('guardian_id', currentFilters.guardians)
                .order('guardian_id', { ascending: true })
                .order('student_id', { ascending: true }),
              gs => `${gs.guardian_id}|${gs.student_id}`
            );
          } catch (guardianStudentsError) {
            console.error("Error querying student_guardian table:", guardianStudentsError);
            toast.error('Error al obtener la relación estudiante-apoderado');
            guardianStudents = null;
          }

          if (guardianStudents && guardianStudents.length > 0) {
            const studentIdsFromGuardians = guardianStudents.map(gs => String(gs.student_id));
            result = result.filter(fee => {
              if (!fee.student || typeof fee.student.id === 'undefined') return false;
              const feeStudentIdAsString = String(fee.student.id);
              return studentIdsFromGuardians.includes(feeStudentIdAsString);
            });

            if (import.meta.env.DEV) console.log(`After guardian filtering: ${result.length} records remain`);
          } else if (guardianStudents) {
            if (import.meta.env.DEV) console.log('No students found for selected guardians');
            result = [];
          }
        } catch (error) {
          console.error("Error in guardian filtering:", error);
          toast.error('Error al filtrar por apoderados');
        }
      }

      // Apply course filter (student.curso is the embedded course object)
      if (currentFilters.courses && currentFilters.courses.length > 0) {
        result = result.filter(fee => currentFilters.courses.includes(fee.student?.curso?.id));

        if (import.meta.env.DEV) console.log(`After course filtering: ${result.length} records`);
      }

      if (import.meta.env.DEV) console.log(`After filtering: ${result.length} records`);
      setData(result);
    } catch (error) {
      failed = true;
      console.error('Error fetching fees:', error);

      if (error.message && error.message.includes('network')) {
        toast.error('No se pudo conectar con el servidor. Verifique su conexión a internet e intente nuevamente.');
      } else if (error.code === 'PGRST116') {
        toast.error('Error en los filtros aplicados. Revise los filtros e intente nuevamente.');
      } else {
        toast.error(friendlyError(error, 'No se pudieron cargar los aranceles. Recargue la página e intente nuevamente.'));
      }
      setData([]);
    } finally {
      setLoading(false);
    }
    return !failed;
  };

  const fetchReferenceData = async () => {
    try {
      if (import.meta.env.DEV) console.log("Fetching reference data...");

      const [guardiansData, coursesData, studentsData, sgData] = await Promise.all([
        fetchAllPages(() => supabase.from('guardians').select('id, first_name, last_name, run', { count: 'exact' }).order('last_name', { ascending: true }).order('id', { ascending: true }), g => g.id),
        fetchAllPages(() => supabase.from('cursos').select('id, nom_curso, nivel', { count: 'exact' }).order('id', { ascending: true }), c => c.id),
        fetchAllPages(() => supabase.from('students').select('id, first_name, apellido_paterno, whole_name, run', { count: 'exact' }).order('id', { ascending: true }), s => s.id),
        fetchAllPages(() => supabase.from('student_guardian').select('student_id, guardian_id', { count: 'exact' }).order('student_id', { ascending: true }).order('guardian_id', { ascending: true }), sg => `${sg.student_id}|${sg.guardian_id}`)
      ]);

      const sgMap = {};
      sgData.forEach(sg => {
        if (!sgMap[sg.student_id]) sgMap[sg.student_id] = [];
        sgMap[sg.student_id].push(sg.guardian_id);
      });
      setStudentGuardianMap(sgMap);

      const processedGuardians = guardiansData.map(g => ({
        id: g.id,
        name: `${g.last_name || ''}, ${g.first_name || ''}`.trim(),
        run: g.run
      }));
      setGuardians(processedGuardians);
      setCourses(coursesData);

      const processedStudents = studentsData.map(s => ({
        id: s.id,
        name: s.whole_name || `${s.first_name || ''} ${s.apellido_paterno || ''}`.trim(),
        run: s.run
      }));
      setStudents(processedStudents);

      if (import.meta.env.DEV) console.log("Reference data loaded:", processedGuardians.length, "guardians,", coursesData.length, "courses,", processedStudents.length, "students");
    } catch (error) {
      console.error('Error fetching reference data:', error);
      toast.error('Error al cargar los datos de referencia');
    }
  };

  const handleApplyFilters = async (newFilters) => {
    const safeNewFilters = {
      ...newFilters,
      guardians: Array.isArray(newFilters.guardians) ? [...newFilters.guardians] : [],
      courses: Array.isArray(newFilters.courses) ? [...newFilters.courses] : [],
      students: Array.isArray(newFilters.students) ?
        newFilters.students.map(id => String(id)) : []
    };

    if (import.meta.env.DEV && safeNewFilters.students.length > 0) {
      console.log("Student IDs after normalization:", safeNewFilters.students);
    }

    setFilters(safeNewFilters);

    const hasChanges = Object.keys(safeNewFilters).some(key => {
      if (Array.isArray(safeNewFilters[key]) && Array.isArray(filters[key])) {
        if (safeNewFilters[key].length !== filters[key].length) return true;
        const newSet = new Set(safeNewFilters[key]);
        const currentSet = new Set(filters[key]);
        for (const item of newSet) {
          if (!currentSet.has(item)) return true;
        }
        for (const item of currentSet) {
          if (!newSet.has(item)) return true;
        }
        return false;
      }
      return safeNewFilters[key] !== filters[key];
    });

    if (import.meta.env.DEV) console.log("Has filter changes:", hasChanges);

    if (hasChanges) {
      const toastId = toast.loading('Aplicando filtros...');
      const ok = await fetchData(safeNewFilters);
      if (ok) {
        toast.success('Filtros aplicados exitosamente', { id: toastId });
      } else {
        toast.dismiss(toastId);
      }
    } else {
      if (import.meta.env.DEV) console.log("No filter changes detected, fetching with current filters");
      await fetchData(safeNewFilters);
    }
  };

  const handleResetFilters = async () => {
    if (import.meta.env.DEV) console.log("Resetting filters to defaults");
    const defaults = buildDefaultFilters(academicYear);
    setFilters(defaults);
    const ok = await fetchData(defaults);
    if (ok) toast.success('Filtros restablecidos exitosamente');
  };

  return {
    filters,
    setFilters,
    appliedFilters,
    loading,
    data,
    filteredData,
    guardians,
    courses,
    students,
    studentGuardianMap,
    guardianDebtMap,
    activeTab,
    setActiveTab,
    getFilteredData,
    handleApplyFilters,
    handleResetFilters,
  };
}
