import { useState } from 'react';
import { format } from 'date-fns';
import toast from 'react-hot-toast';
import { PDFReport } from '../../components/reporting/PDFReport';
import { generateLibroMatriculaReport, generateFiconReport, generateChequesReport } from '../../services/reporting';
import { parseCalendarDate } from '../../services/feeService';
import { normalizeRun } from '../../utils/rut';

const MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * Debt summary for reports. Becas (`es_beca`) are excluded from debt by client
 * decision, and the overdue condition is computed from calendar dates instead of
 * the stored status, which nothing recalculates.
 */
export function calculateSummaryData(data) {
  if (!data || data.length === 0) {
    return { totalPaid: 0, totalPending: 0, totalOverdue: 0, paymentCount: 0, delinquencyRate: "0.0" };
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const countable = data.filter(item => item && item.status !== 'cancelled' && item.es_beca !== true);
  const amount = item => parseFloat(item.amount || 0) || 0;
  const isOverdue = item => {
    if (item.status === 'paid') return false;
    const due = parseCalendarDate(item.due_date);
    return Boolean(due && due < today);
  };

  const totalPaid = countable.filter(item => item.status === 'paid').reduce((sum, item) => sum + amount(item), 0);
  const totalPending = countable.filter(item => item.status !== 'paid' && !isOverdue(item)).reduce((sum, item) => sum + amount(item), 0);
  const totalOverdue = countable.filter(isOverdue).reduce((sum, item) => sum + amount(item), 0);
  const overdueFees = countable.filter(isOverdue).length;
  const activeFees = countable.length;
  const delinquencyRate = activeFees > 0 ? ((overdueFees / activeFees) * 100).toFixed(1) : "0.0";

  return { totalPaid, totalPending, totalOverdue, paymentCount: data.length, delinquencyRate };
}

function buildReportTitle(filters, guardians, courses) {
  let title = filters.year ? `Informe de Aranceles ${filters.year}` : 'Informe de Aranceles';
  if (filters.guardians?.length > 0) {
    const names = filters.guardians.map(id => guardians.find(g => g.id === id)?.name || 'Apoderado').join(', ');
    title += ` - Apoderados: ${names}`;
  }
  if (filters.courses?.length > 0) {
    const names = filters.courses.map(id => courses.find(c => c.id === id)?.nom_curso || 'Curso').join(', ');
    title += ` - Cursos: ${names}`;
  }
  if (filters.status !== 'all') {
    const statusText = filters.status === 'paid' ? 'Pagado' : filters.status === 'pending' ? 'Pendiente' : 'Vencido';
    title += ` - Estado: ${statusText}`;
  }
  return title;
}

function buildReadableFilters(filters, guardians, courses, students = []) {
  return {
    'Período': filters.startDate && filters.endDate
      ? `${format(new Date(filters.startDate), 'dd/MM/yyyy')} - ${format(new Date(filters.endDate), 'dd/MM/yyyy')}`
      : 'Todos',
    'Estado': filters.status === 'all' ? 'Todos'
      : filters.status === 'paid' ? 'Pagado'
      : filters.status === 'pending' ? 'Pendiente'
      : 'Vencido',
    'Apoderados': filters.guardians.length > 0
      ? filters.guardians.map(id => guardians.find(g => g.id === id)?.name || id).join(', ')
      : 'Todos',
    'Cursos': filters.courses.length > 0
      ? filters.courses.map(id => courses.find(c => c.id === id)?.nom_curso || id).join(', ')
      : 'Todos',
    'Estudiantes': (filters.students || []).length > 0
      ? filters.students.map(id => students.find(s => String(s.id) === String(id))?.name || id).join(', ')
      : 'Todos',
    'Mes': filters.month !== 'all'
      ? MONTHS[parseInt(filters.month) - 1] || filters.month
      : 'Todos',
    'Año': filters.year || 'Todos'
  };
}

function formatDataForExport(validData) {
  return validData.map(item => ({
    'Estudiante': item.student?.whole_name || `${item.student?.first_name || ''} ${item.student?.apellido_paterno || ''}`,
    'Curso': item.student?.curso?.nom_curso || 'Sin asignar',
    'Año': item.year_academico || 'N/A',
    'RUN': item.student?.run || 'N/A',
    'Cuota N°': item.numero_cuota || 'N/A',
    'Monto': parseInt(item.amount || 0).toLocaleString('es-CL'),
    'Estado': item.status === 'paid' ? 'Pagado' : item.status === 'pending' ? 'Pendiente' : item.status === 'cancelled' ? 'Anulado' : 'Vencido',
    'Fecha Vencimiento': item.due_date ? format(new Date(item.due_date), 'dd/MM/yyyy') : 'N/A',
    'Fecha Pago': item.payment_date ? format(new Date(item.payment_date), 'dd/MM/yyyy') : 'N/A',
    'Método Pago': item.payment_method || 'N/A'
  }));
}

/**
 * Traduce los filtros aplicados de Reportes a los criterios que consumen los
 * reportes de Matrícula (Libro, FICON, Cheques): año de matrícula, sólo
 * matrículas finalizadas, estudiantes (por RUN o por apoderado), cursos y fechas.
 */
export function buildMatriculaCriteria(appliedFilters, { guardians = [], courses = [], students = [], studentGuardianMap = {} } = {}) {
  const year = parseInt(appliedFilters.year, 10);
  const hasYear = !Number.isNaN(year);

  let studentIds = null;
  if (appliedFilters.students?.length > 0) {
    studentIds = new Set(appliedFilters.students.map(String));
  } else if (appliedFilters.guardians?.length > 0) {
    const selected = new Set(appliedFilters.guardians);
    studentIds = new Set(
      Object.keys(studentGuardianMap).filter(sid => (studentGuardianMap[sid] || []).some(gid => selected.has(gid)))
    );
  }
  const runs = studentIds
    ? new Set(students.filter(s => studentIds.has(String(s.id)) && s.run).map(s => normalizeRun(s.run)))
    : null;
  const courseNames = appliedFilters.courses?.length > 0
    ? new Set(courses.filter(c => appliedFilters.courses.includes(c.id)).map(c => c.nom_curso).filter(Boolean))
    : null;

  const labels = {
    'Año': hasYear ? String(year) : 'Todos',
    'Matrículas': 'Finalizadas',
    'Apoderados': appliedFilters.guardians?.length > 0
      ? appliedFilters.guardians.map(id => guardians.find(g => g.id === id)?.name || id).join(', ')
      : 'Todos',
    'Cursos': courseNames ? [...courseNames].join(', ') : 'Todos',
    'Estudiantes': appliedFilters.students?.length > 0
      ? appliedFilters.students.map(id => students.find(s => String(s.id) === String(id))?.name || id).join(', ')
      : 'Todos',
    'Período': appliedFilters.startDate || appliedFilters.endDate
      ? `${appliedFilters.startDate || '...'} a ${appliedFilters.endDate || '...'}`
      : 'Todos',
    'Mes': appliedFilters.month && appliedFilters.month !== 'all'
      ? MONTHS[parseInt(appliedFilters.month, 10) - 1] || appliedFilters.month
      : 'Todos'
  };

  return {
    year: hasYear ? year : null,
    enrollmentStatus: 'completed',
    runs,
    studentIds,
    guardianIds: appliedFilters.guardians?.length > 0 ? new Set(appliedFilters.guardians) : null,
    courseNames,
    dateFrom: appliedFilters.startDate || null,
    dateTo: appliedFilters.endDate || null,
    month: appliedFilters.month && appliedFilters.month !== 'all' ? parseInt(appliedFilters.month, 10) : null,
    labels
  };
}

function triggerDownload(blob, filename) {
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.URL.revokeObjectURL(url);
}

const errorToastText = (error, fallback) =>
  String(error?.message || '').startsWith('No se encontraron') ? error.message : fallback;

export function useReportExport({
  data, filters, guardians, courses, getFilteredData, chartRefs,
  students = [], studentGuardianMap = {}, guardianDebtMap = {}, studentRows = [], guardianRows = [],
}) {
  const [exporting, setExporting] = useState(false);

  const handleExport = async (type) => {
    try {
      setExporting(true);

      if (filters.students?.length > 0 && data.length === 0) {
        toast.error('No se encontraron aranceles para el estudiante seleccionado');
        setExporting(false);
        return;
      }

      const filteredExportData = getFilteredData(data);

      if (import.meta.env.DEV) console.log('Export preparation:', {
        totalRecords: data.length,
        filteredRecords: filteredExportData.length,
      });

      const validData = filteredExportData.filter(item =>
        item && item.student && (item.student.first_name || item.student.whole_name)
      );

      if (validData.length === 0) {
        if (import.meta.env.DEV) console.warn('No valid data for export after filtering');
        toast.error('No hay datos válidos para exportar');
        setExporting(false);
        return;
      }

      const reportTitle = buildReportTitle(filters, guardians, courses);
      const readableFilters = buildReadableFilters(filters, guardians, courses, students);
      const formattedData = formatDataForExport(validData);
      const summaryData = calculateSummaryData(validData);

      if (type === 'excel') {
        try {
          toast.loading('Generando Excel, por favor espere...', { id: 'export-excel' });

          const ExcelJS = await import('exceljs');
          const wb = new ExcelJS.Workbook();

          // Info sheet
          const filterWs = wb.addWorksheet('Información');
          const filterInfo = [
            [reportTitle],
            ['Generado el:', format(new Date(), 'dd/MM/yyyy HH:mm')],
            [''],
            ['Filtros aplicados:'],
            ['Período:', readableFilters['Período']],
            ['Estado:', readableFilters['Estado']],
            ['Apoderados:', readableFilters['Apoderados']],
            ['Cursos:', readableFilters['Cursos']],
            ['Estudiantes:', readableFilters['Estudiantes']],
            ['Mes:', readableFilters['Mes']],
            ['Año:', readableFilters['Año']],
            [''],
            ['Resumen:'],
            ['Total Pagado:', `$${summaryData.totalPaid.toLocaleString('es-CL')}`],
            ['Total Pendiente:', `$${summaryData.totalPending.toLocaleString('es-CL')}`],
            ['Total Vencido:', `$${summaryData.totalOverdue.toLocaleString('es-CL')}`],
            ['Cantidad de Pagos:', summaryData.paymentCount.toString()],
            ['Tasa de Morosidad:', `${summaryData.delinquencyRate}%`]
          ];
          filterInfo.forEach(row => filterWs.addRow(row));
          filterWs.getColumn(1).width = 25;
          filterWs.getColumn(2).width = 50;

          // Data sheet
          const formattedForExcel = formattedData.map(item => ({
            'Estudiante': item['Estudiante'] || 'N/A',
            'Curso': item['Curso'] || 'N/A',
            'Año': item['Año'] || 'N/A',
            'RUN': item['RUN'] || 'N/A',
            'Cuota N°': item['Cuota N°'] || 'N/A',
            'Monto': item['Monto'] || '0',
            'Estado': item['Estado'] || 'N/A',
            'Fecha Vencimiento': item['Fecha Vencimiento'] || 'N/A',
            'Fecha Pago': item['Fecha Pago'] || 'N/A',
            'Método Pago': item['Método Pago'] || 'N/A'
          }));

          const ws = wb.addWorksheet('Aranceles');
          const headers = Object.keys(formattedForExcel[0] || {});
          ws.addRow(headers);
          formattedForExcel.forEach(row => ws.addRow(Object.values(row)));
          [30, 15, 8, 12, 10, 12, 10, 16, 16, 15].forEach((width, i) => {
            ws.getColumn(i + 1).width = width;
          });

          const timestamp = format(new Date(), 'yyyyMMdd_HHmmss');
          const buffer = await wb.xlsx.writeBuffer();
          triggerDownload(
            new Blob([buffer], { type: XLSX_MIME }),
            `informe_aranceles_${timestamp}.xlsx`
          );
          toast.success('Datos exportados exitosamente a Excel', { id: 'export-excel' });
        } catch (excelError) {
          console.error('Error exporting to Excel:', excelError);
          toast.error('Error al exportar a Excel', { id: 'export-excel' });
        }
      } else if (type === 'pdf') {
        try {
          toast.loading('Generando PDF, por favor espere...', { id: 'export-pdf' });
          await new Promise(resolve => setTimeout(resolve, 500));

          const report = new PDFReport(reportTitle, readableFilters);
          report.addHeader();
          report.addSummary(summaryData);
          report.addPaymentsTable(validData);

          for (const { ref, title } of [
            { ref: chartRefs.paymentsOverview, title: 'Resumen de Pagos' },
            { ref: chartRefs.paymentStatus, title: 'Estado de Pagos' },
            { ref: chartRefs.paymentMethods, title: 'Métodos de Pago' },
          ]) {
            if (ref.current) {
              try { await report.addChart(ref.current, title); } catch (e) {
                console.error(`Error adding chart "${title}":`, e);
              }
            }
          }

          report.addFooter();
          const timestamp = format(new Date(), 'yyyyMMdd_HHmmss');
          report.save(`informe_aranceles_${timestamp}.pdf`);
          toast.success('PDF generado exitosamente', { id: 'export-pdf' });
        } catch (pdfError) {
          console.error('Error generating PDF:', pdfError);
          toast.error('Error al generar el PDF', { id: 'export-pdf' });
        }
      }
    } catch (error) {
      console.error('Error exporting data:', error);
      toast.error('Error al exportar los datos');
    } finally {
      setExporting(false);
    }
  };

  const getMatriculaCriteria = () => buildMatriculaCriteria(filters, { guardians, courses, students, studentGuardianMap });

  const handleExportLibroMatricula = async () => {
    try {
      setExporting(true);
      toast.loading('Generando Libro de Matrícula...', { id: 'export-libro' });
      const criteria = getMatriculaCriteria();
      const blob = await generateLibroMatriculaReport(criteria);
      const yearTag = criteria.year != null ? `${criteria.year}_` : '';
      triggerDownload(blob, `Libro_Matricula_${yearTag}${format(new Date(), 'yyyyMMdd_HHmm')}.xlsx`);
      toast.success('Libro de Matrícula descargado', { id: 'export-libro' });
    } catch (error) {
      console.error('Error exporting Libro Matricula:', error);
      toast.error(errorToastText(error, 'Error al generar reporte'), { id: 'export-libro' });
    } finally {
      setExporting(false);
    }
  };

  const handleExportFicon = async () => {
    try {
      setExporting(true);
      toast.loading('Generando Reporte FICON...', { id: 'export-ficon' });
      const criteria = getMatriculaCriteria();
      const blob = await generateFiconReport(criteria);
      const yearTag = criteria.year != null ? `${criteria.year}_` : '';
      triggerDownload(blob, `Reporte_FICON_${yearTag}${format(new Date(), 'yyyyMMdd_HHmm')}.xlsx`);
      toast.success('Reporte FICON descargado', { id: 'export-ficon' });
    } catch (error) {
      console.error('Error exporting FICON:', error);
      toast.error(errorToastText(error, 'Error al generar reporte FICON'), { id: 'export-ficon' });
    } finally {
      setExporting(false);
    }
  };

  const handleExportCheques = async () => {
    try {
      setExporting(true);
      toast.loading('Generando Reporte Cheques...', { id: 'export-cheques' });
      const criteria = getMatriculaCriteria();
      const blob = await generateChequesReport(criteria);
      const yearTag = criteria.year != null ? `${criteria.year}_` : '';
      triggerDownload(blob, `Reporte_Cheques_${yearTag}${format(new Date(), 'yyyyMMdd_HHmm')}.xlsx`);
      toast.success('Reporte de Cheques descargado', { id: 'export-cheques' });
    } catch (error) {
      console.error('Error exporting Cheques:', error);
      toast.error(errorToastText(error, 'Error al generar reporte de Cheques'), { id: 'export-cheques' });
    } finally {
      setExporting(false);
    }
  };

  const exportRows = async ({ type, rows, title, sheetName, filenamePrefix, toastId, pdfTitle, columnWidths }) => {
    const readableFilters = buildReadableFilters(filters, guardians, courses, students);
    try {
      setExporting(true);
      if (type === 'excel') {
        toast.loading('Generando Excel, por favor espere...', { id: toastId });
        try {
          const ExcelJS = await import('exceljs');
          const wb = new ExcelJS.Workbook();
          const info = wb.addWorksheet('Información');
          info.addRow([title]);
          info.addRow(['Generado el:', format(new Date(), 'dd/MM/yyyy HH:mm')]);
          info.addRow([]);
          info.addRow(['Filtros aplicados:']);
          ['Año', 'Apoderados', 'Cursos', 'Estudiantes'].forEach(key => info.addRow([`${key}:`, readableFilters[key]]));
          info.getColumn(1).width = 20;
          info.getColumn(2).width = 60;

          const ws = wb.addWorksheet(sheetName);
          const headers = Object.keys(rows[0]);
          ws.addRow(headers);
          rows.forEach(row => ws.addRow(Object.values(row)));
          headers.forEach((header, i) => {
            const maxLength = Math.max(header.length, ...rows.map(row => String(row[header] ?? '').length));
            ws.getColumn(i + 1).width = Math.min(maxLength + 2, 50);
          });

          const buffer = await wb.xlsx.writeBuffer();
          triggerDownload(new Blob([buffer], { type: XLSX_MIME }), `${filenamePrefix}_${format(new Date(), 'yyyyMMdd_HHmmss')}.xlsx`);
          toast.success('Datos exportados exitosamente a Excel', { id: toastId });
        } catch (excelError) {
          console.error(`Error exporting ${sheetName} to Excel:`, excelError);
          toast.error('Error al exportar a Excel', { id: toastId });
        }
      } else {
        toast.loading('Generando PDF, por favor espere...', { id: toastId });
        await new Promise(resolve => setTimeout(resolve, 300));
        try {
          const report = new PDFReport(title, readableFilters);
          report.addHeader();
          report.addSimpleTable(pdfTitle, Object.keys(rows[0]), rows.map(row => Object.values(row)), columnWidths);
          report.addFooter();
          report.save(`${filenamePrefix}_${format(new Date(), 'yyyyMMdd_HHmmss')}.pdf`);
          toast.success('PDF generado exitosamente', { id: toastId });
        } catch (pdfError) {
          console.error(`Error generating ${sheetName} PDF:`, pdfError);
          toast.error('Error al generar el PDF', { id: toastId });
        }
      }
    } finally {
      setExporting(false);
    }
  };

  const handleExportStudents = async (type) => {
    if (!studentRows.length) {
      toast.error('No hay estudiantes para exportar');
      return;
    }
    const rows = studentRows.map(s => ({
      'Nombre': s.whole_name || s.name || `${s.first_name || ''} ${s.apellido_paterno || ''}`.trim(),
      'RUN': s.run || 'N/A',
      'Curso': s.curso?.nom_curso || 'No asignado'
    }));
    await exportRows({
      type, rows,
      title: `Estudiantes ${filters.year || ''}`.trim(),
      sheetName: 'Estudiantes',
      filenamePrefix: 'estudiantes',
      toastId: 'export-students',
      pdfTitle: 'Detalle de Estudiantes',
      columnWidths: { 0: { cellWidth: 90 }, 1: { cellWidth: 35 }, 2: { cellWidth: 40 } }
    });
  };

  const handleExportGuardians = async (type) => {
    if (!guardianRows.length) {
      toast.error('No hay apoderados para exportar');
      return;
    }
    const fmt = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
    const rows = guardianRows.map(g => {
      const debt = guardianDebtMap[g.id] || { total: 0, paid: 0, pending: 0, overdue: 0 };
      return {
        'Nombre': g.name || '',
        'RUN': g.run || '-',
        'Total': fmt(debt.total),
        'Pagado': fmt(debt.paid),
        'Pendiente': fmt(debt.pending),
        'Vencido': fmt(debt.overdue)
      };
    });
    await exportRows({
      type, rows,
      title: `Apoderados ${filters.year || ''}`.trim(),
      sheetName: 'Apoderados',
      filenamePrefix: 'apoderados',
      toastId: 'export-guardians',
      pdfTitle: 'Detalle de Apoderados',
      columnWidths: { 0: { cellWidth: 55 }, 1: { cellWidth: 25 }, 2: { cellWidth: 18 }, 3: { cellWidth: 18 }, 4: { cellWidth: 18 }, 5: { cellWidth: 18 } }
    });
  };

  return {
    exporting,
    handleExport,
    handleExportLibroMatricula,
    handleExportFicon,
    handleExportCheques,
    handleExportStudents,
    handleExportGuardians,
  };
}
