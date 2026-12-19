import { useState, useEffect, useCallback } from 'react';
import {
  updateEnrollmentMeta,
  sha256,
  signEnrollmentDocument,
  buildEnrollmentPaymentPlan,
  saveChequesForEnrollment,
  ensureEnrollmentDocuments,
  assignEnrollmentFolio,
} from '../../services/matricula';
import {
  finalizeEnrollmentPreview,
  finalizeEnrollmentConfirm,
  approveEnrollmentPaymentPlans,
  fetchCurrentApprovedPlan,
} from '../../services/matricula';
import {
  buildPrestacionPayload,
  renderPrestacionWithAnnex,
  renderSingleDocument,
  createPrestacionDocument,
  mergeHtmlDocuments,
} from '../../services/matricula';
import { generatePDFFromHTML, downloadPDFBlob } from '../../services/pdfGenerator';
import { sendEmailViaFunction, blobToBase64 } from '../../services/email';
import {
  buildEnrollmentReceiptHtml,
  generateEnrollmentReceiptPdf,
} from '../../services/enrollmentReceipt';
import { escapeHtml } from '../../utils/html';
import { friendlyError } from '../../utils/friendlyError';
import toast from 'react-hot-toast';

/**
 * Compares approved plans ignoring JSON key order.
 */
function samePlans(a, b) {
  const normalize = (value) => {
    if (Array.isArray(value)) return value.map(normalize);
    if (value && typeof value === 'object') {
      return Object.keys(value).sort().reduce((acc, key) => {
        acc[key] = normalize(value[key]);
        return acc;
      }, {});
    }
    return value ?? null;
  };
  if (!a || !b) return false;
  return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
}

/**
 * Handles document generation, preview, PDF download, email, signing, and enrollment finalization.
 *
 * @param {Object} deps
 * @param {Object|null} deps.user - authenticated user
 * @param {Object|null} deps.guardian - guardian record
 * @param {Object|null} deps.enrollment - enrollment record
 * @param {Array} deps.students - enrolled students
 * @param {number} deps.year - academic year
 * @param {boolean} deps.assistedMode - staff assisted mode
 * @param {Object} deps.economic - global economic data
 * @param {Object} deps.studentEconomicMap - per-student economic data
 * @param {Object} deps.paymentMethod - payment method flags
 * @param {boolean} deps.descuentoPlanilla - descuento por planilla flag
 * @param {Object} deps.descuentoInfo - descuento info { porcentaje, motivo, condiciones }
 * @param {boolean} deps.prioritario - algún alumno prioritario (anexo PRIORITARIO)
 * @param {boolean} deps.allPrioritario - todos los alumnos prioritarios (sin anexos de pago)
 * @param {Array} deps.cheques - cheques data
 * @param {Object|null} deps.paymentPlan - current payment plan
 * @param {Array} deps.availableYearCourses - courses for year
 * @param {Object} deps.aggregatedEconomicTotals - aggregated totals
 * @param {number} deps.totalNetMonthlyInstallment - net monthly installment
 * @param {Object} deps.debtInfo - debt info { total, items }
 * @param {Function} deps.setEnrollment - setter for enrollment
 * @param {Function} deps.setLoading - setter for loading state
 * @param {Function} deps.reloadEnrollmentStudents - reload students
 * @param {Function} deps.setStep - step setter from navigation hook
 * @param {Function} deps.navigate - react-router navigate
 */
export function useDocumentGeneration({
  user,
  guardian,
  enrollment,
  students,
  year,
  assistedMode,
  economic,
  studentEconomicMap,
  paymentMethod,
  descuentoPlanilla,
  descuentoInfo,
  prioritario,
  allPrioritario = prioritario,
  cheques,
  paymentPlan,
  availableYearCourses,
  aggregatedEconomicTotals,
  totalNetMonthlyInstallment,
  debtInfo,
  setEnrollment,
  setLoading,
  reloadEnrollmentStudents,
  setStep,
  navigate,
}) {
  const [previewHtml, setPreviewHtml] = useState('');
  const [previewParts, setPreviewParts] = useState(null);
  const [documentRecord, setDocumentRecord] = useState(null);
  const [sendingPagare, setSendingPagare] = useState(false);
  const [autoDocSyncing, setAutoDocSyncing] = useState(false);

  // Finalize state
  const [finalizing, setFinalizing] = useState(false);
  const [finalizeOpen, setFinalizeOpen] = useState(false);
  const [finalizePreview, setFinalizePreview] = useState(null);
  const [finalizeAlert, setFinalizeAlert] = useState(null);
  const [enrollmentFolio, setEnrollmentFolio] = useState(null);
  const [sendingEnrollmentReceipt, setSendingEnrollmentReceipt] = useState(false);
  const [showSuccessModal, setShowSuccessModal] = useState(false);

  // Clear finalize alert when guardian changes
  useEffect(() => {
    if (!guardian) setFinalizeAlert(null);
  }, [guardian?.id]);

  // Auto document generation effect (debounced)
  useEffect(() => {
    if (!enrollment || !guardian) return;
    const timer = setTimeout(async () => {
      try {
        setAutoDocSyncing(true);
        const debtTotal = debtInfo?.total || 0;
        await ensureEnrollmentDocuments({
          enrollment,
          guardian,
          students,
          meta: enrollment.meta || {},
          debtTotal,
        });
      } catch (e) {
        console.warn('Auto-doc generation error', e);
      } finally {
        setAutoDocSyncing(false);
      }
    }, 550);
    return () => clearTimeout(timer);
  }, [enrollment?.id, guardian?.id, students, enrollment?.meta, prioritario, descuentoPlanilla, paymentMethod, economic, debtInfo?.total]);

  // Record assisted mode auditing in enrollment meta
  useEffect(() => {
    if (!assistedMode) return;
    if (!enrollment || !guardian || !user) return;
    updateEnrollmentMeta(enrollment.id, {
      assisted_by_user_id: user.id,
      assisted_by_role: user.profile,
      assisted_by_name: user.email || null,
      assisted_at: new Date().toISOString(),
    });
  }, [assistedMode, enrollment?.id, guardian?.id, user?.id]);

  // ---------- HELPERS ----------

  const _buildStudentsWithCourse = useCallback(() => {
    return students.map(s => {
      const econ = studentEconomicMap?.[s.id];
      const cursoId = econ?.curso_sugerido;
      let curso_nombre = s.curso_nombre || s.curso || s.grade || s.nivel || 'Sin curso asignado';
      if (cursoId && Array.isArray(availableYearCourses)) {
        const curso = availableYearCourses.find(c => c.id === cursoId);
        if (curso) {
          curso_nombre = curso.nom_curso || `${curso.nivel ?? ''}${curso.letra_curso ? ` ${curso.letra_curso}` : ''}`.trim() || 'Sin nombre';
        }
      }
      return { ...s, curso_nombre, prioritario: econ?.prioritario === true };
    });
  }, [students, studentEconomicMap, availableYearCourses]);

  const _buildPerStudentEconomic = useCallback(() => {
    const descuentoMetaPorcentaje = Number(descuentoInfo.porcentaje_descuento) || 0;
    return students.map(s => {
      const econ = studentEconomicMap?.[s.id] || {};
      // Un alumno prioritario no aporta montos al contrato (exento de matrícula y colegiatura).
      const colegAnual = econ.prioritario === true ? 0 : Number(econ.colegiatura_anual ?? economic.colegiatura_anual) || 0;
      const porcentajeDescAlumno = typeof econ.porcentaje_descuento === 'number' ? econ.porcentaje_descuento : descuentoMetaPorcentaje;
      const montoTotalDescAlumno = colegAnual > 0 && porcentajeDescAlumno > 0 ? Math.round(colegAnual * (porcentajeDescAlumno / 100)) : 0;
      const montoNetoAnualAlumno = Math.max(0, colegAnual - montoTotalDescAlumno);
      return {
        student_id: s.id,
        colegiatura_anual: colegAnual,
        porcentaje_descuento: porcentajeDescAlumno,
        monto_total_descuento: montoTotalDescAlumno,
        monto_neto_anual: montoNetoAnualAlumno,
      };
    });
  }, [students, studentEconomicMap, economic, descuentoInfo]);

  /**
   * Builds the contract payload. `subsetStudents` (list from _buildStudentsWithCourse) limits the
   * contract to those students: in a mixed family the paying contract covers only the students who
   * pay and the exempt contract only the prioritario ones.
   */
  const _buildPayload = useCallback((subsetStudents) => {
    const studentsWithCourse = _buildStudentsWithCourse();
    const ids = subsetStudents ? new Set(subsetStudents.map((s) => s.id)) : null;
    const studentsForPayload = ids ? studentsWithCourse.filter((s) => ids.has(s.id)) : studentsWithCourse;
    const perStudentEconomic = ids
      ? _buildPerStudentEconomic().filter((e) => ids.has(e.student_id))
      : _buildPerStudentEconomic();
    const exemptOnly = studentsForPayload.length > 0 && studentsForPayload.every((s) => s.prioritario === true);
    const econNumbers = exemptOnly ? {} : {
      monto_matricula: aggregatedEconomicTotals.totalMatricula || undefined,
      colegiatura_anual: aggregatedEconomicTotals.totalColegiatura || undefined,
      cantidad_cuotas: aggregatedEconomicTotals.cantidadCuotas || undefined,
      monto_cuota: aggregatedEconomicTotals.cantidadCuotas > 0
        ? Math.round(aggregatedEconomicTotals.totalNeto / aggregatedEconomicTotals.cantidadCuotas)
        : undefined,
      dia_vencimiento: aggregatedEconomicTotals.diaVencimiento || undefined,
    };

    const descuentoMetaPorcentaje = Number(descuentoInfo.porcentaje_descuento) || 0;

    const payload = buildPrestacionPayload({
      guardian,
      year,
      students: studentsForPayload,
      economic: econNumbers,
      paymentMethod: exemptOnly ? undefined : paymentMethod,
      cheques: exemptOnly ? undefined : cheques,
      perStudentEconomic,
      descuento: !exemptOnly && descuentoMetaPorcentaje > 0
        ? { porcentaje: descuentoMetaPorcentaje, motivo: descuentoInfo.motivo || '', condiciones: descuentoInfo.condiciones || '' }
        : null,
      paymentPlan: exemptOnly ? null : (paymentPlan || null),
    });

    try {
      payload.folio_number = (enrollment?.id ? String(enrollment.id).slice(0, 8) : Date.now().toString().slice(-8)).toUpperCase();
    } catch {}

    return payload;
  }, [guardian, year, enrollment, paymentMethod, cheques, descuentoInfo, paymentPlan, aggregatedEconomicTotals, _buildStudentsWithCourse, _buildPerStudentEconomic]);

  // ---------- GENERATE PREVIEW ----------

  const handleGeneratePagare = useCallback(async () => {
    if (!guardian || !enrollment) {
      if (!guardian) toast.error('No se han cargado los datos del apoderado. Por favor, actualice la página.');
      else toast.error('No se ha iniciado el proceso de matrícula. Por favor, seleccione el año académico e inicie nuevamente.');
      return;
    }

    setLoading(true);

    // Familia mixta (alumnos prioritarios y alumnos que pagan): dos contratos, uno por situacion.
    const allStudents = _buildStudentsWithCourse();
    const mixed = prioritario && !allPrioritario;
    const exemptStudents = mixed ? allStudents.filter((s) => s.prioritario === true) : [];
    const payingStudents = mixed ? allStudents.filter((s) => s.prioritario !== true) : null;

    const prestacionPayload = _buildPayload(payingStudents);
    const exemptPayload = mixed ? _buildPayload(exemptStudents) : null;

    // Pre-assign enrollment folio so pagaré shows the real folio number
    const assignedFolio = await assignEnrollmentFolio(enrollment.id);
    if (assignedFolio) {
      prestacionPayload.folio_number = assignedFolio;
      if (exemptPayload) exemptPayload.folio_number = assignedFolio;
    }

    const annex = allPrioritario ? null : descuentoPlanilla ? 'descuento' : paymentMethod.pagare ? 'pagare' : null;
    const html = renderPrestacionWithAnnex(prestacionPayload, { annex });
    const contractPrioritarioHtml = exemptPayload ? renderSingleDocument(exemptPayload, 'contract') : null;

    setPreviewHtml(html);

    // Build separate HTML parts for per-document preview
    try {
      const contractOnlyHtml = renderSingleDocument(prestacionPayload, 'contract');
      const pagareHtml = !allPrioritario && paymentMethod.pagare ? renderSingleDocument(prestacionPayload, 'pagare') : null;
      const descuentoHtml = !allPrioritario && descuentoPlanilla ? renderSingleDocument(prestacionPayload, 'descuento') : null;
      const prioritarioHtml = prioritario ? renderSingleDocument(exemptPayload || prestacionPayload, 'prioritario') : null;
      setPreviewParts({
        contractHtml: contractOnlyHtml,
        contractPrioritarioHtml,
        pagareHtml,
        descuentoHtml,
        prioritarioHtml,
        excluded: { contract: false, contractPrioritario: false, pagare: false, descuento: false, prioritario: false },
        selected: 'contract',
      });
    } catch (e) {
      console.error('Error building per-document preview parts:', e?.message || e);
      setPreviewParts(null);
    }

    // Create document record
    const contentHash = await sha256(html);
    const doc = await createPrestacionDocument({
      enrollmentId: enrollment.id,
      payload: prestacionPayload,
      finalContent: html,
      contentHash,
    });
    if (contractPrioritarioHtml) {
      await createPrestacionDocument({
        enrollmentId: enrollment.id,
        type: 'PRESTACION_PRIORITARIO',
        payload: exemptPayload,
        finalContent: contractPrioritarioHtml,
        contentHash: await sha256(contractPrioritarioHtml),
      });
    }
    setDocumentRecord(doc);

    // Persist cheques with document_id — use the real enrollment folio
    if (paymentMethod?.cheques && Array.isArray(cheques) && cheques.length && doc?.id) {
      try {
        const folioNumber = assignedFolio || doc.id.substring(0, 8).toUpperCase();
        await saveChequesForEnrollment({
          enrollmentId: enrollment.id,
          cheques: cheques.map((c, idx) => ({
            numero_cuota: c.numero_cuota ?? idx + 1,
            numero_serie: c.numero_serie,
            banco: c.banco,
            fecha_emision: c.fecha_emision,
            monto: Number(c.monto) || 0,
            notas: c.notas || '',
          })),
          documentId: doc.id,
          folioNumber,
          createdBy: user?.id || null,
        });
      } catch (e) {
        console.error('❌ Error saving cheques:', e?.message || e);
        toast.error('Error al guardar cheques. Verifique en la base de datos.');
      }
    }

    setLoading(false);

    if (doc) {
      setStep(2);
      toast.success('Vista previa del Contrato de Prestación generada. Revise el documento antes de descargar.');
    }
  }, [guardian, enrollment, _buildPayload, _buildStudentsWithCourse, prioritario, allPrioritario, descuentoPlanilla, paymentMethod, cheques, user, setLoading, setStep]);

  // ---------- BUNDLE ----------

  const _buildPreviewBundleHtml = useCallback(() => {
    if (!previewParts) return previewHtml;
    // Mixta: Contrato Prioritario + Anexo Prioritario, luego Contrato que paga + su anexo de pago.
    const order = previewParts.contractPrioritarioHtml
      ? ['contractPrioritario', 'prioritario', 'contract', 'pagare', 'descuento']
      : ['contract', 'pagare', 'descuento', 'prioritario'];
    const htmlByKey = {
      contractPrioritario: previewParts.contractPrioritarioHtml,
      prioritario: prioritario ? previewParts.prioritarioHtml : null,
      contract: previewParts.contractHtml,
      pagare: allPrioritario ? null : previewParts.pagareHtml,
      descuento: allPrioritario ? null : previewParts.descuentoHtml,
    };
    const parts = order
      .filter((key) => htmlByKey[key] && !previewParts.excluded?.[key])
      .map((key) => htmlByKey[key]);
    if (parts.length === 0 && previewParts.contractHtml) parts.push(previewParts.contractHtml);
    if (parts.length === 0) return previewHtml;
    return parts.length === 1 ? parts[0] : mergeHtmlDocuments(parts);
  }, [previewHtml, previewParts, prioritario, allPrioritario]);

  // ---------- DOWNLOAD PDF ----------

  const handleDownloadPDF = useCallback(async () => {
    if (!previewHtml || !guardian) {
      toast.error('Debe generar el contrato primero usando el botón "Generar Vista Previa" antes de poder descargarlo.');
      return;
    }
    try {
      toast.loading('Generando PDF...', { id: 'pdf-download' });
      const folioNumber = documentRecord?.id ? documentRecord.id.substring(0, 8).toUpperCase() : Date.now().toString().slice(-8);

      const htmlForDownload = _buildPreviewBundleHtml();

      const pdfBlob = await generatePDFFromHTML({
        htmlContent: htmlForDownload,
        includeHeader: true,
        includeSignatureSection: true,
        folioNumber,
        guardianRun: guardian.run,
      });
      downloadPDFBlob(pdfBlob, `Contrato_Prestacion_${year}_${guardian?.run || 'documento'}.pdf`);
      toast.success('PDF descargado exitosamente', { id: 'pdf-download' });
    } catch (err) {
      console.error('Download PDF error:', err?.message || err);
      toast.error(friendlyError(err, 'No se pudo generar el PDF. Verifique su conexión e intente nuevamente; si el problema persiste, contacte a la administración.'), { id: 'pdf-download' });
    }
  }, [previewHtml, guardian, documentRecord, _buildPreviewBundleHtml, year]);

  // ---------- PRINT ----------

  const handlePrint = useCallback(async (mode = 'all') => {
    if (!previewHtml) {
      toast.error('Debe generar el contrato primero usando el botón "Generar Vista Previa" antes de poder imprimirlo.');
      return;
    }
    try {
      let htmlToPrint = previewHtml;
      if (mode === 'contract') {
        htmlToPrint = previewParts?.contractHtml || previewHtml;
      } else if (mode === 'contractPrioritario') {
        if (!previewParts?.contractPrioritarioHtml) {
          toast.error('No hay contrato prioritario disponible para imprimir.');
          return;
        }
        htmlToPrint = previewParts.contractPrioritarioHtml;
      } else if (mode === 'pagare') {
        if (!previewParts?.pagareHtml) {
          toast.error('No hay pagaré disponible para imprimir.');
          return;
        }
        htmlToPrint = previewParts.pagareHtml;
      } else if (mode === 'prioritario') {
        if (!previewParts?.prioritarioHtml) {
          toast.error('No hay anexo prioritario disponible para imprimir.');
          return;
        }
        htmlToPrint = previewParts.prioritarioHtml;
      } else {
        htmlToPrint = _buildPreviewBundleHtml();
      }

      const printWindow = window.open('', '_blank');
      if (!printWindow) { toast.error('No se pudo abrir la ventana de impresión'); return; }
      printWindow.document.open();
      printWindow.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8" /></head><body>`);
      printWindow.document.write(htmlToPrint);
      printWindow.document.write('</body></html>');
      printWindow.document.close();
      printWindow.focus();
      setTimeout(() => printWindow.print(), 500);
    } catch (err) {
      console.error('Print error:', err?.message || err);
      toast.error('Error al abrir la ventana de impresión. Verifique que su navegador permita ventanas emergentes.');
    }
  }, [previewHtml, previewParts, _buildPreviewBundleHtml]);

  // ---------- INDIVIDUAL PDF DOWNLOAD ----------

  const handleDownloadIndividualPDF = useCallback(async (type) => {
    if (!guardian || !enrollment) return;
    try {
      toast.loading(`Generando ${type}...`, { id: 'pdf-download-single' });
      // En familia mixta cada documento cubre solo su grupo: el exento o el que paga.
      const mixed = prioritario && !allPrioritario;
      const allStudents = _buildStudentsWithCourse();
      const wantsExempt = type === 'contractPrioritario' || type === 'prioritario';
      const subset = mixed
        ? allStudents.filter((s) => (wantsExempt ? s.prioritario === true : s.prioritario !== true))
        : undefined;
      const payload = _buildPayload(subset);

      const enrollmentFolioFromMeta = enrollment?.meta?.folio;
      const folioNumber = enrollmentFolioFromMeta
        || (documentRecord?.id
          ? documentRecord.id.substring(0, 8).toUpperCase()
          : (enrollment?.id ? String(enrollment.id).slice(0, 8) : Date.now().toString().slice(-8)).toUpperCase());
      payload.folio_number = folioNumber;

      const html = renderSingleDocument(payload, type === 'contractPrioritario' ? 'contract' : type);
      const pdfBlob = await generatePDFFromHTML({
        htmlContent: html, includeHeader: true, includeSignatureSection: true, folioNumber, guardianRun: guardian.run,
      });
      const typeLabel = { contract: 'Contrato', contractPrioritario: 'Contrato_Prioritario', pagare: 'Pagare', descuento: 'Anexo_Descuento', prioritario: 'Anexo_Prioritario' }[type] || 'Documento';
      const filename = `${typeLabel}_${year}_${guardian.run}.pdf`;
      downloadPDFBlob(pdfBlob, filename);
      toast.success('Descarga completada', { id: 'pdf-download-single' });
    } catch (e) {
      console.error('Error downloading single PDF:', e?.message || e);
      toast.error(friendlyError(e, 'No se pudo descargar el documento. Verifique su conexión e intente nuevamente.'), { id: 'pdf-download-single' });
    }
  }, [guardian, enrollment, year, prioritario, allPrioritario, documentRecord, _buildStudentsWithCourse, _buildPayload]);

  // ---------- EMAIL ----------

  const handleSendPagareEmail = useCallback(async () => {
    if (!previewHtml || !guardian) {
      if (!previewHtml) toast.error('Debe generar el contrato primero usando el botón "Generar Vista Previa" antes de enviarlo por correo.');
      else toast.error('No se encontraron los datos del apoderado. Por favor, actualice la página.');
      return;
    }
    if (!guardian.email) {
      toast.error('No tiene un correo electrónico registrado en el sistema. Por favor, contacte a secretaría administrativa para actualizar su información de contacto.');
      return;
    }
    try {
      setSendingPagare(true);
      toast.loading('Generando y enviando Pagaré...', { id: 'pagare-send' });
      const folioNumber = documentRecord?.id ? documentRecord.id.substring(0, 8).toUpperCase() : Date.now().toString().slice(-8);
      const pdfBlob = await generatePDFFromHTML({
        htmlContent: _buildPreviewBundleHtml(), includeHeader: true, includeSignatureSection: true, folioNumber, guardianRun: guardian.run,
      });
      const base64 = await blobToBase64(pdfBlob);
      const filename = `Contrato_Prestacion_${year}_${guardian?.run || 'documento'}.pdf`;
      const subject = `Contrato de Prestación Matrícula ${year} - Winterhill`;
      const html = `<p>Estimado(a) ${escapeHtml(guardian.first_name)} ${escapeHtml(guardian.last_name)},</p>
        <p>Adjuntamos el Contrato de Prestación (y anexos, si corresponden) para la matrícula ${escapeHtml(year)}. Por favor, revise el documento y conserve una copia para sus registros.</p>
        <p>Saludos cordiales,<br/>Corporación Educacional Winterhill</p>`;
      await sendEmailViaFunction({
        to: guardian.email, subject, html, type: 'prestacion', related_id: documentRecord?.id || undefined,
        attachments: [{ filename, content: base64, type: 'application/pdf' }],
      });
      toast.success('Contrato de Prestación enviado por correo', { id: 'pagare-send' });
    } catch (err) {
      console.error('Enviar pagaré error:', err?.message || err);
      toast.error(friendlyError(err, 'No se pudo enviar el contrato por correo. Verifique el correo del apoderado y su conexión, e intente nuevamente.'), { id: 'pagare-send' });
    } finally {
      setSendingPagare(false);
    }
  }, [previewHtml, guardian, documentRecord, year, _buildPreviewBundleHtml]);

  // ---------- SIGN ----------

  const handleSign = useCallback(async () => {
    if (!documentRecord) return;
    setLoading(true);
    const ok = await signEnrollmentDocument(documentRecord.id, 'checkbox', user?.id);
    setLoading(false);
    if (ok) toast.success('Contrato firmado');
  }, [documentRecord, user, setLoading]);

  // ---------- FINALIZE ----------

  // Curso elegido por alumno para el año de la matrícula; el RPC valida el grado.
  const buildStudentCourses = useCallback(() => {
    const map = {};
    (students || []).forEach(st => {
      const cursoId = studentEconomicMap?.[st.id]?.curso_sugerido;
      if (cursoId) map[st.id] = cursoId;
    });
    return map;
  }, [students, studentEconomicMap]);

  const handleFinalizePreview = useCallback(async () => {
    if (!enrollment?.id) return;
    try {
      setFinalizing(true);
      setFinalizeAlert(null);
      toast.loading('Preparando finalización...', { id: 'finalize-enrollment' });

      const studentsCount = Array.isArray(students) ? students.length : 0;
      const cuotasCount = aggregatedEconomicTotals.cantidadCuotas > 0 ? aggregatedEconomicTotals.cantidadCuotas : Number(economic.cantidad_cuotas) || 10;
      const diaVencimiento = aggregatedEconomicTotals.diaVencimiento > 0 ? aggregatedEconomicTotals.diaVencimiento : Number(economic.dia_vencimiento) || 5;

      // Every enrolled student needs a plan, including zero-amount (prioritario) students.
      const perStudentPlans = {};
      (students || []).forEach((st) => {
        const stEcon = studentEconomicMap?.[st.id] || {};
        // El flag global solo aplica cuando el alumno no tiene ficha economica propia.
        const stEsPrioritario = stEcon.prioritario === true
          || (prioritario && studentEconomicMap?.[st.id] === undefined);
        const econ = stEsPrioritario ? {} : stEcon;
        // Un alumno prioritario no arrastra los montos globales: queda en 0 cuotas.
        const stColegiatura = stEsPrioritario ? 0 : (Number(econ.colegiatura_anual ?? economic.colegiatura_anual) || 0);
        const stDescuento = Number(econ.monto_total_descuento) || 0;
        const stCuotas = stEsPrioritario ? 0 : Math.max(0, Number(econ.cantidad_cuotas) || cuotasCount || 0);
        const stNeto = Math.max(0, stColegiatura - stDescuento);
        perStudentPlans[st.id] = (stNeto > 0 && stCuotas > 0
          ? buildEnrollmentPaymentPlan({
              enrollmentYear: year,
              economic: { colegiatura_anual: stNeto, cantidad_cuotas: stCuotas, dia_vencimiento: diaVencimiento },
              paymentMethodFlags: paymentMethod,
            })
          : null) || {
          n_cuotas: 0,
          monto_total: 0,
          monto_por_cuota: 0,
          primer_vencimiento: null,
          dia_vencimiento: diaVencimiento,
          payment_method: null,
          cuotas: [],
        };
      });

      // Only staff approve plans; guardians can finish an already approved plan.
      if (assistedMode && studentsCount > 0) {
        const current = await fetchCurrentApprovedPlan(enrollment.id).catch(() => null);
        if (!samePlans(current?.plans, perStudentPlans)) {
          await approveEnrollmentPaymentPlans(enrollment.id, perStudentPlans);
          // Documents must reference the new approved version.
          await ensureEnrollmentDocuments({
            enrollment,
            guardian,
            students,
            meta: enrollment.meta || {},
            debtTotal: debtInfo?.total || 0,
          });
        }
      }

      const preview = await finalizeEnrollmentPreview(enrollment.id, {
        student_courses: buildStudentCourses(),
      });
      setFinalizePreview(preview);
      setFinalizeOpen(true);
      toast.dismiss('finalize-enrollment');
    } catch (error) {
      console.error('Error previewing finalization:', error?.message || error);
      toast.error(friendlyError(error, 'No se pudo preparar la confirmación de matrícula. Verifique que completó todos los pasos e intente nuevamente; si el problema persiste, contacte a secretaría administrativa.'), { id: 'finalize-enrollment' });
    } finally {
      setFinalizing(false);
    }
  }, [enrollment, guardian, students, debtInfo, economic, aggregatedEconomicTotals, prioritario, year, paymentMethod, studentEconomicMap, assistedMode, buildStudentCourses]);

  const handleFinalizeConfirm = useCallback(async () => {
    if (!enrollment?.id) return;
    try {
      setFinalizing(true);
      toast.loading('Finalizando matrícula...', { id: 'finalize-enrollment' });
      const result = await finalizeEnrollmentConfirm(enrollment.id, {
        student_courses: buildStudentCourses(),
      });
      setFinalizeAlert({ type: 'success', message: `Matrícula finalizada correctamente. Folio: ${result.folio || 'N/A'}` });
      setEnrollmentFolio(result.folio || null);
      setEnrollment(prev => ({ ...prev, status: 'completed' }));
      if (reloadEnrollmentStudents) await reloadEnrollmentStudents();
      toast.success('Matrícula finalizada exitosamente', { id: 'finalize-enrollment' });
    } catch (error) {
      console.error('Error finalizing enrollment:', error?.message || error);
      const rawMessage = error?.message || '';
      const isDuplicateFeeError = rawMessage.includes('unique_fee_student_guardian_quota') || rawMessage.includes('duplicate key value') || rawMessage.includes('ya existen cuotas');
      const isAlreadyCompleted = rawMessage.includes('ENROLLMENT_COMPLETED');
      const isCourseError = rawMessage.includes('CURSO_INVALIDO') || rawMessage.includes('CURSO_FALTANTE') || rawMessage.includes('ALUMNO_EGRESADO');
      const alreadyEnrolledDetail = (rawMessage.match(/ALUMNO_YA_MATRICULADO:\s*(.+)$/i) || [])[1];
      setFinalizeAlert({
        type: 'error',
        message: alreadyEnrolledDetail
          ? `No se puede finalizar la matrícula: ${alreadyEnrolledDetail}. El alumno debe quedar en una sola matrícula del año.`
          : isAlreadyCompleted
          ? 'Esta matrícula ya fue finalizada; no es necesario volver a confirmarla. Revise el folio en la lista de matrículas y el contrato generado.'
          : isCourseError
          ? friendlyError(error, 'El curso de matrícula no es válido. Revise "Curso para matrícula" en Datos Económicos y vuelva a intentarlo.')
          : isDuplicateFeeError
          ? 'No se pudo finalizar la matrícula porque ya existen cuotas generadas para este estudiante y apoderado. Verifique que no haya finalizado esta matrícula antes. Si el problema persiste, contacte a secretaría administrativa indicando el RUT del alumno y del apoderado.'
          : friendlyError(error, 'No se pudo finalizar la matrícula. Revise que todos los pasos estén completos e intente nuevamente; si el problema persiste, contacte a secretaría administrativa.'),
      });
    } finally {
      setFinalizing(false);
    }
  }, [enrollment, setEnrollment, reloadEnrollmentStudents, buildStudentCourses]);

  // ---------- ENROLLMENT RECEIPT ----------

  const _buildReceiptStudents = useCallback(() => {
    return students.map(s => {
      const econ = studentEconomicMap?.[s.id];
      const cursoId = econ?.curso_sugerido;
      let courseName = s.target_course || s.curso_nombre || s.curso;
      if (cursoId && Array.isArray(availableYearCourses)) {
        const found = availableYearCourses.find(c => c.id === cursoId);
        if (found) courseName = found.nom_curso || `${found.nivel || ''} ${found.letra_curso || ''}`.trim();
      }
      return { name: s.whole_name || `${s.first_name} ${s.last_name}`, nivel: s.target_nivel || s.nivel, course: courseName };
    });
  }, [students, studentEconomicMap, availableYearCourses]);

  const handleDownloadEnrollmentReceipt = useCallback(async () => {
    if (!enrollmentFolio || !guardian) return;
    try {
      toast.loading('Generando comprobante...', { id: 'receipt-dl' });
      const receiptData = {
        folio: enrollmentFolio,
        guardianName: `${guardian.first_name} ${guardian.last_name}`,
        guardianRun: guardian.run,
        guardianEmail: guardian.email,
        year: enrollment?.year || year,
        createdAt: new Date().toISOString(),
        students: _buildReceiptStudents(),
      };
      await generateEnrollmentReceiptPdf(receiptData, 'download');
      toast.success('Comprobante descargado', { id: 'receipt-dl' });
    } catch (error) {
      console.error('Error downloading receipt:', error?.message || error);
      toast.error(error?.message?.includes('folio') ? 'Falta el número de folio. Finalice la matrícula antes de descargar el comprobante.' : friendlyError(error, 'No se pudo generar el comprobante de matrícula. Intente nuevamente; si el problema persiste, contacte a secretaría administrativa.'), { id: 'receipt-dl' });
    }
  }, [enrollmentFolio, guardian, enrollment, year, _buildReceiptStudents]);

  const handleEmailEnrollmentReceipt = useCallback(async () => {
    if (!enrollmentFolio || !guardian?.email) return;
    try {
      setSendingEnrollmentReceipt(true);
      toast.loading('Enviando comprobante...', { id: 'receipt-email' });

      const guardianFullName = `${guardian.first_name} ${guardian.last_name}`.trim();
      const studentNames = (Array.isArray(students) ? students : []).map(s => (s?.whole_name || `${s?.first_name || ''} ${s?.last_name || ''}`.trim()).trim()).filter(Boolean);
      const studentsLabel = studentNames.length ? studentNames.join(', ') : 'estudiante(s)';

      const emailSubject = `Comprobante de Matrícula ${year} — Folio ${enrollmentFolio}`;
      const emailBodyHtml = [
        `<p>Hola ${escapeHtml(guardianFullName || 'Apoderado(a)')},</p>`,
        `<p>Adjuntamos el comprobante de matrícula del/los estudiante(s) <strong>${escapeHtml(studentsLabel)}</strong> correspondiente al año <strong>${escapeHtml(enrollment?.year || year)}</strong>.</p>`,
        `<p>Folio: <strong>${escapeHtml(enrollmentFolio)}</strong></p>`,
        `<p>Saludos,<br/>Colegio Winterhill</p>`,
      ].join('');

      const receiptData = {
        folio: enrollmentFolio,
        guardianName: guardianFullName,
        guardianRun: guardian.run,
        guardianEmail: guardian.email,
        year: enrollment?.year || year,
        createdAt: new Date().toISOString(),
        students: _buildReceiptStudents(),
      };

      const html = buildEnrollmentReceiptHtml(receiptData);

      let pdfBlob;
      try {
        pdfBlob = await generatePDFFromHTML({ htmlContent: html, orientation: 'portrait', format: 'a4', margin: 0, includeHeader: false, includeSignatureSection: false, folioNumber: enrollmentFolio });
      } catch (pdfError) {
        console.warn('PDF generation failed, falling back to HTML email:', pdfError?.message || pdfError);
        await sendEmailViaFunction({ to: guardian.email, subject: emailSubject, html, type: 'comprobante' });
        toast.success('Comprobante enviado como correo HTML (PDF no disponible)', { id: 'receipt-email' });
        return;
      }

      const base64 = await blobToBase64(pdfBlob);
      await sendEmailViaFunction({
        to: guardian.email, subject: emailSubject, html: emailBodyHtml, type: 'comprobante',
        attachments: [{ filename: `Comprobante_Matricula_${enrollmentFolio}.pdf`, content: base64, type: 'application/pdf' }],
      });
      toast.success('Comprobante enviado por correo', { id: 'receipt-email', duration: 8000 });
    } catch (error) {
      console.error('Error emailing receipt:', error?.message || error);
      toast.error(friendlyError(error, 'No se pudo enviar el comprobante por correo. Descárguelo manualmente o intente nuevamente más tarde.'), { id: 'receipt-email', duration: 6000 });
    } finally {
      setSendingEnrollmentReceipt(false);
    }
  }, [enrollmentFolio, guardian, students, enrollment, year, _buildReceiptStudents]);

  return {
    previewHtml,
    setPreviewHtml,
    previewParts,
    setPreviewParts,
    documentRecord,
    setDocumentRecord,
    sendingPagare,
    autoDocSyncing,
    // Finalize
    finalizing,
    finalizeOpen,
    setFinalizeOpen,
    finalizePreview,
    finalizeAlert,
    setFinalizeAlert,
    enrollmentFolio,
    sendingEnrollmentReceipt,
    showSuccessModal,
    setShowSuccessModal,
    // Handlers
    handleGeneratePagare,
    handleDownloadPDF,
    handlePrint,
    handleDownloadIndividualPDF,
    handleSendPagareEmail,
    handleSign,
    handleFinalizePreview,
    handleFinalizeConfirm,
    handleDownloadEnrollmentReceipt,
    handleEmailEnrollmentReceipt,
  };
}
