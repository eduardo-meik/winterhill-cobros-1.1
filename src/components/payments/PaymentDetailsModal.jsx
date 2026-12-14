import React, { useState } from 'react';
import { Dialog } from '@headlessui/react';
import { format } from 'date-fns';
import { Card } from '../ui/Card';
import { useEffect } from 'react';
import { supabase } from '../../services/supabase';
import toast from 'react-hot-toast';
import { usePermissions } from '../../hooks/usePermissions';
import { generateReceiptPdf, buildReceiptEmailHtml } from '../../services/receiptGenerator';
import { sendEmailViaFunction } from '../../services/email';
import { friendlyError } from '../../utils/friendlyError';
import { useFeeMutations } from '../../hooks/mutations/useFeeMutations';

/** Extract year safely from a date string, fallback to current year */
function safeYearFromDate(dateStr) {
  try {
    const d = new Date(dateStr);
    const y = d.getFullYear();
    return Number.isFinite(y) ? y : new Date().getFullYear();
  } catch {
    return new Date().getFullYear();
  }
}

function getStudentDisplayName(student) {
  return student?.whole_name
    || `${student?.first_name || ''} ${student?.apellido_paterno || ''} ${student?.apellido_materno || ''}`.trim();
}

const RECEIPT_GUARDIAN_ROLE_PRIORITY = ['ECONOMICO', 'AMBOS'];

function normalizeGuardianRole(role) {
  return typeof role === 'string' ? role.trim().toUpperCase() : '';
}

function selectReceiptGuardian(rows = []) {
  const validRows = rows.filter((row) => row?.guardian && typeof row.guardian === 'object');
  if (!validRows.length) return null;

  for (const role of RECEIPT_GUARDIAN_ROLE_PRIORITY) {
    const match = validRows.find(
      (row) => normalizeGuardianRole(row.guardian_role) === role && row.guardian?.email
    );
    if (match) return match.guardian;
  }

  const primaryWithEmail = validRows.find((row) => Boolean(row.is_primary) && row.guardian?.email);
  if (primaryWithEmail) return primaryWithEmail.guardian;

  const firstWithEmail = validRows.find((row) => row.guardian?.email);
  if (firstWithEmail) return firstWithEmail.guardian;

  return validRows[0].guardian;
}

async function fetchPreferredGuardian(studentId) {
  if (!studentId) return null;

  const { data, error } = await supabase
    .from('student_guardian')
    .select(`
      guardian_role,
      is_primary,
      guardian:guardians (
        id,
        first_name,
        last_name,
        email,
        phone,
        relationship_type
      )
    `)
    .eq('student_id', studentId)
    .order('is_primary', { ascending: false });

  if (error) throw error;
  return selectReceiptGuardian(data || []);
}

const DetailItem = ({ label, value }) => (
  <div className="space-y-1">
    <dt className="text-sm text-gray-500 dark:text-gray-400">{label}</dt>
    <dd className="text-sm font-medium text-gray-900 dark:text-white">{value}</dd>
  </div>
);

export function PaymentDetailsModal({ payment, onClose, onSuccess }) {
  const currentCalendarYear = new Date().getFullYear();
  // All hooks MUST be called before any conditional return (Rules of Hooks)
  const [guardianInfo, setGuardianInfo] = useState(null);
  const [isEditing, setIsEditing] = useState(false);
  const [formData, setFormData] = useState({
    student_id: payment?.student?.id ?? '',
    amount: payment?.amount ?? 0,
    payment_date: payment?.payment_date ?? '',
    payment_method: payment?.payment_method || '',
    status: payment?.status ?? '',
    num_boleta: payment?.num_boleta || '',
    mov_bancario: payment?.mov_bancario || '',
    notes: payment?.notes || ''
  });
  const permissions = usePermissions();
  const { updateFee, deleteFee } = useFeeMutations();
  const loading = updateFee.isPending || deleteFee.isPending;

  // Registrar pago (ASIST) state
  const [isRegistering, setIsRegistering] = useState(false);
  const [sendingReceipt, setSendingReceipt] = useState(false);
  const [registerData, setRegisterData] = useState({
    amount: payment?.amount ?? 0,
    payment_date: '',
    payment_method: '',
    num_boleta: '',
    mov_bancario: '',
    notes: ''
  });

  useEffect(() => {
    if (!payment?.student?.id) return;
    const fetchGuardianInfo = async () => {
      try {
        const guardian = await fetchPreferredGuardian(payment.student.id);
        setGuardianInfo(guardian);
      } catch (error) {
        console.error('Error fetching guardian info:', error);
      }
    };
    fetchGuardianInfo();
  }, [payment?.student?.id]);

  // Early return AFTER all hooks
  if (!payment) return null;

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData(prev => ({
      ...prev,
      [name]: value
    }));
  };

  const handleSave = async () => {
    try {
      const wasPaid = payment.status === 'paid';
      const willBePaid = formData.status === 'paid';
      const becamePaid = !wasPaid && willBePaid;

      // Validate payment_method before sending to database
      const validPaymentMethods = ["CHEQUE", "TRANSFERENCIA", "TARJETA", "DESCUENTO PLANILLA", "EFECTIVO"];
      
      if (formData.payment_method && !validPaymentMethods.includes(formData.payment_method)) {
        toast.error('Método de pago inválido');
        return;
      }

      await updateFee.mutateAsync({
        id: payment.id,
        expectedStatus: payment.status,
        data: {
          amount: parseFloat(formData.amount),
          // Sin fecha (cuota impaga) debe ir NULL: el trigger la completa al pasar a pagado.
          payment_date: formData.payment_date || null,
          payment_method: formData.payment_method || null,
          status: formData.status,
          num_boleta: formData.num_boleta,
          mov_bancario: formData.mov_bancario,
          notes: formData.notes,
          updated_at: new Date().toISOString()
        }
      });

      toast.success('Pago actualizado exitosamente');
      // If ADMIN (or any role) changed status to paid, offer printing the receipt
      if (becamePaid) {
        const wantsReceipt = window.confirm('¿Desea imprimir el recibo?');
        if (wantsReceipt) {
          const cashierName = permissions?.user?.user_metadata?.full_name 
            || permissions?.user?.email 
            || 'Usuario';
          const year = safeYearFromDate(formData.payment_date);
          await generateReceiptPdf({
            feeId: payment.id,
            studentName: getStudentDisplayName(payment.student),
            courseName: payment.student?.curso?.nom_curso || null,
            numeroCuota: payment.numero_cuota || null,
            yearAcademico: year,
            amount: Number(formData.amount || payment.amount),
            paymentDate: formData.payment_date || new Date().toISOString(),
            paymentMethod: formData.payment_method || payment.payment_method || '—',
            movBancario: formData.mov_bancario || null,
            notes: formData.notes || null,
            cashierName,
          });
        }

        try {
          const receiptGuardian = guardianInfo || await fetchPreferredGuardian(payment?.student?.id);
          if (receiptGuardian?.email) {
            const cashierName = permissions?.user?.user_metadata?.full_name
              || permissions?.user?.email
              || 'Usuario';
            const year = safeYearFromDate(formData.payment_date || payment.payment_date || new Date().toISOString());
            const html = buildReceiptEmailHtml({
              feeId: payment.id,
              studentName: getStudentDisplayName(payment.student),
              courseName: payment.student?.curso?.nom_curso || null,
              numeroCuota: payment.numero_cuota || null,
              yearAcademico: year,
              amount: Number(formData.amount || payment.amount),
              paymentDate: formData.payment_date || payment.payment_date || new Date().toISOString(),
              paymentMethod: formData.payment_method || payment.payment_method || '—',
              movBancario: formData.mov_bancario || payment.mov_bancario || null,
              notes: formData.notes || payment.notes || null,
              cashierName,
            });
            const subject = `Comprobante de Pago - Colegio Winterhill - ${new Date().toLocaleDateString('es-CL')}`;
            await sendEmailViaFunction({
              to: receiptGuardian.email,
              subject,
              html,
              type: 'receipt',
              related_id: payment.id,
            });
            toast.success('Recibo enviado al correo del apoderado económico');
          } else {
            toast.error('Pago marcado como pagado, pero el apoderado económico no tiene correo registrado.');
          }
        } catch (emailError) {
          console.error('Error sending automatic receipt email:', emailError);
          toast.error(friendlyError(emailError, 'Pago guardado, pero no se pudo enviar el recibo por correo.'));
        }
      }
      onSuccess?.();
      onClose();
    } catch (error) {
      console.error('Error:', error);
      const stale = String(error?.message || '').includes('La cuota cambió de estado');
      toast.error(stale
        ? 'La cuota ya fue actualizada por otro usuario. Cierre esta ventana, revise el pago actualizado y vuelva a intentarlo.'
        : 'Error al actualizar el pago');
    }
  };

  const handleDelete = async () => {
    const confirmed = window.confirm('¿Estás seguro de que deseas eliminar este pago? Esta acción no se puede deshacer.');
    if (!confirmed) return;

    try {
      await deleteFee.mutateAsync(payment.id);
      toast.success('Pago eliminado exitosamente');
      onSuccess?.();
      onClose();
    } catch (error) {
      console.error('Error:', error);
      toast.error('Error al eliminar el pago');
    }
  };

  // Helpers for Registrar pago
  const handleRegisterChange = (e) => {
    const { name, value } = e.target;
    setRegisterData(prev => ({ ...prev, [name]: value }));
  };

  const handleRegisterPay = async () => {
    try {
      // Basic validations
      const amountNum = Number(payment.amount);
      if (!registerData.payment_date) {
        toast.error('La fecha de pago es requerida');
        return;
      }
      if (!registerData.payment_method) {
        toast.error('El método de pago es requerido');
        return;
      }
      if (!Number.isFinite(amountNum) || amountNum <= 0) {
        toast.error('El monto debe ser mayor a 0');
        return;
      }

      // Build update payload
      const year = payment?.year_academico || safeYearFromDate(registerData.payment_date);

      await updateFee.mutateAsync({
        id: payment.id,
        expectedStatus: payment.status,
        data: {
          amount: amountNum,
          payment_date: registerData.payment_date,
          payment_method: registerData.payment_method,
          status: 'paid',
          num_boleta: registerData.num_boleta || null,
          mov_bancario: registerData.mov_bancario || null,
          notes: registerData.notes || null,
          year_academico: year
        }
      });

      toast.success('Pago registrado exitosamente');
      setIsRegistering(false);
      // Offer receipt printing for ASIST (and any role using this flow)
      const wantsReceipt = window.confirm('¿Desea imprimir el recibo?');
      if (wantsReceipt) {
        const cashierName = permissions?.user?.user_metadata?.full_name 
          || permissions?.user?.email 
          || 'Usuario';
        await generateReceiptPdf({
          feeId: payment.id,
          studentName: getStudentDisplayName(payment.student),
          courseName: payment.student?.curso?.nom_curso || null,
          numeroCuota: payment.numero_cuota || null,
          yearAcademico: year,
          amount: amountNum,
          paymentDate: registerData.payment_date,
          paymentMethod: registerData.payment_method,
          movBancario: registerData.mov_bancario || null,
          notes: registerData.notes || null,
          cashierName,
        });
      }
      onSuccess?.();
      onClose();
    } catch (err) {
      console.error('Registrar pago error:', err);
      toast.error(friendlyError(err, 'Error al registrar el pago.'));
    }
  };

  // Print receipt for already paid fees
  const handlePrintReceipt = async () => {
    try {
      toast.loading('Generando recibo...', { id: 'print-receipt' });
      const cashierName = permissions?.user?.user_metadata?.full_name 
        || permissions?.user?.email 
        || 'Usuario';
      const year = (() => {
        if (payment.year_academico) return payment.year_academico;
        return safeYearFromDate(payment.payment_date);
      })();
      await generateReceiptPdf({
        feeId: payment.id,
        studentName: getStudentDisplayName(payment.student),
        courseName: payment.student?.curso?.nom_curso || null,
        numeroCuota: payment.numero_cuota || null,
        yearAcademico: year,
        amount: Number(payment.amount),
        paymentDate: payment.payment_date || new Date().toISOString(),
        paymentMethod: payment.payment_method || '—',
        movBancario: payment.mov_bancario || null,
        notes: payment.notes || null,
        cashierName,
      });
      toast.success('Recibo generado', { id: 'print-receipt' });
    } catch (err) {
      console.error('Error al generar recibo:', err);
      toast.error('No se pudo generar el recibo', { id: 'print-receipt' });
    }
  };

  // Email receipt to guardian
  const handleEmailReceipt = async () => {
    try {
      if (!guardianInfo?.email) {
        toast.error('El apoderado no tiene email registrado');
        return;
      }
      setSendingReceipt(true);
      toast.loading('Enviando recibo...', { id: 'send-receipt' });
      const cashierName = permissions?.user?.user_metadata?.full_name 
        || permissions?.user?.email 
        || 'Usuario';
      const year = (() => {
        if (payment.year_academico) return payment.year_academico;
        return safeYearFromDate(payment.payment_date || formData.payment_date);
      })();
      const html = buildReceiptEmailHtml({
        feeId: payment.id,
        studentName: getStudentDisplayName(payment.student),
        courseName: payment.student?.curso?.nom_curso || null,
        numeroCuota: payment.numero_cuota || null,
        yearAcademico: year,
        amount: Number(payment.amount),
        paymentDate: payment.payment_date || formData.payment_date || new Date().toISOString(),
        paymentMethod: payment.payment_method || formData.payment_method || '—',
        movBancario: payment.mov_bancario || formData.mov_bancario || null,
        notes: payment.notes || formData.notes || null,
        cashierName,
      });
      const subject = `Comprobante de Pago - Colegio Winterhill - ${new Date().toLocaleDateString('es-CL')}`;
      await sendEmailViaFunction({
        to: guardianInfo.email,
        subject,
        html,
        type: 'receipt',
        related_id: payment.id,
      });
      toast.success('Recibo enviado por correo', { id: 'send-receipt' });
    } catch (err) {
      console.error('Enviar recibo error:', err);
      toast.error(friendlyError(err, 'No se pudo enviar el recibo.'), { id: 'send-receipt' });
    } finally {
      setSendingReceipt(false);
    }
  };

  return (
    <Dialog
      open={true}
      onClose={onClose}
      className="relative z-50"
    >
      <div className="fixed inset-0 bg-black/20 dark:bg-black/40" aria-hidden="true" />

      <div className="fixed inset-0 flex items-center justify-center p-4">
        {/* Apply flex column layout and max height to the panel */}
        <Dialog.Panel className="w-full max-w-2xl flex flex-col max-h-[90vh]">
          <Card className="flex flex-col flex-1 overflow-hidden"> {/* Ensure Card also flexes */}
            {/* Header */}
            <div className="flex items-center justify-between p-6 border-b border-gray-100 dark:border-gray-800 shrink-0">
              <div>
                <Dialog.Title className="text-lg font-semibold text-gray-900 dark:text-white">
                  Detalles del Pago
                </Dialog.Title>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  {getStudentDisplayName(payment.student)}
                </p>
              </div>
              <button
                onClick={onClose}
                aria-label="Cerrar"
                className="p-2 text-gray-400 hover:text-gray-500 dark:hover:text-gray-300"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Content - Make this part scrollable */}
            <div className="flex-1 overflow-y-auto p-6"> {/* Changed classes */}
              {isEditing ? (
                <div className="space-y-6"> {/* Form container */}
                  <div className="grid grid-cols-2 gap-6">
                    <div className="col-span-2">
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        Estudiante
                      </label>
                      {/* Display current student info instead of searchable dropdown to avoid conflicts */}
                      <div className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white">
                        <div className="flex items-center gap-3">
                          <div>
                            <p className="text-sm font-medium">
                              {payment.student?.whole_name || `${payment.student?.first_name || ''} ${payment.student?.apellido_paterno || ''}`}
                            </p>
                            <p className="text-xs text-gray-500 dark:text-gray-400">
                              {payment.student?.run} - {payment.student?.curso?.nom_curso || 'Sin curso asignado'}
                            </p>
                          </div>
                        </div>
                      </div>
                      <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                        El estudiante no puede ser cambiado durante la edición para evitar conflictos de datos
                      </p>
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        Monto
                      </label>
                      <input
                        type="number"
                        name="amount"
                        value={formData.amount}
                        onChange={handleChange}
                        step="0.01"
                        min="0"
                        className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-hover text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        Estado
                      </label>
                      <select
                        name="status"
                        value={formData.status}
                        onChange={handleChange}
                        className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-hover text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      >
                        <option value="paid">Pagado</option>
                        <option value="pending">Pendiente</option>
                        <option value="overdue">Vencido</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        Fecha de Pago
                      </label>
                      <input
                        type="date"
                        name="payment_date"
                        value={formData.payment_date || ''}
                        onChange={handleChange}
                        className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-hover text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        Método de Pago
                      </label>
                      <select
                        name="payment_method"
                        value={formData.payment_method}
                        onChange={handleChange}
                        className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-hover text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      >
                        <option value="">Seleccionar...</option>
                        <option value="CHEQUE">Cheque</option>
                        <option value="TRANSFERENCIA">Transferencia</option>
                        <option value="TARJETA">Tarjeta</option>
                        <option value="DESCUENTO PLANILLA">Descuento Planilla</option>
                        <option value="EFECTIVO">Efectivo</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        Folio Boleta
                      </label>
                      <input
                        type="text"
                        name="num_boleta"
                        value={formData.num_boleta}
                        onChange={handleChange}
                        className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-hover text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        Movimiento Bancario
                      </label>
                      <input
                        type="text"
                        name="mov_bancario"
                        value={formData.mov_bancario}
                        onChange={handleChange}
                        className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-hover text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      />
                    </div>

                    <div className="col-span-2">
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        Notas
                      </label>
                      <textarea
                        name="notes"
                        value={formData.notes}
                        onChange={handleChange}
                        rows={3}
                        className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-hover text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      />
                    </div>
                  </div>
                </div>
              ) : isRegistering ? (
                <div className="space-y-6">
                  <h3 className="text-sm font-medium text-gray-900 dark:text-white">Registrar pago</h3>
                  <div className="grid grid-cols-2 gap-6">
                    {/* Cuota y Monto (solo lectura) */}
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Cuota número</label>
                      <div className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white">
                        {payment.numero_cuota || 'No especificado'}
                      </div>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Monto</label>
                      <div className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white">
                        ${payment.amount?.toLocaleString?.() || Number(payment.amount).toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Fecha de Pago *</label>
                      <input
                        type="date"
                        name="payment_date"
                        value={registerData.payment_date}
                        onChange={handleRegisterChange}
                        className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-hover text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Método de Pago *</label>
                      <select
                        name="payment_method"
                        value={registerData.payment_method}
                        onChange={handleRegisterChange}
                        className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-hover text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      >
                        <option value="">Seleccionar...</option>
                        <option value="CHEQUE">Cheque</option>
                        <option value="TRANSFERENCIA">Transferencia</option>
                        <option value="TARJETA">Tarjeta</option>
                        <option value="DESCUENTO PLANILLA">Descuento Planilla</option>
                        <option value="EFECTIVO">Efectivo</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Folio Boleta</label>
                      <input
                        type="text"
                        name="num_boleta"
                        value={registerData.num_boleta}
                        onChange={handleRegisterChange}
                        className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-hover text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Movimiento Bancario</label>
                      <input
                        type="text"
                        name="mov_bancario"
                        value={registerData.mov_bancario}
                        onChange={handleRegisterChange}
                        className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-hover text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Notas</label>
                      <textarea
                        name="notes"
                        value={registerData.notes}
                        onChange={handleRegisterChange}
                        rows={3}
                        className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-hover text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-6"> {/* Details container */}
                   {/* Student Info */}
                   <div className="col-span-2 p-4 bg-gray-50 dark:bg-dark-hover rounded-lg">
                     <h3 className="text-sm font-medium text-gray-900 dark:text-white mb-3">
                       Información del Estudiante
                     </h3>
                     <div className="grid grid-cols-2 gap-4">
                       <DetailItem 
                         label="Nombre Completo" 
                         value={getStudentDisplayName(payment.student)}
                       />
                       <DetailItem 
                         label="Curso" 
                         value={payment.student?.curso?.nom_curso || 'No asignado'}
                       />
                     </div>
                   </div>
                   {/* Guardian Info */}
                   {guardianInfo && (
                     <div className="col-span-2 p-4 bg-gray-50 dark:bg-dark-hover rounded-lg">
                       <h3 className="text-sm font-medium text-gray-900 dark:text-white mb-3">
                         Información del Apoderado
                       </h3>
                       <div className="grid grid-cols-2 gap-4">
                         <DetailItem 
                           label="Nombre Completo" 
                           value={`${guardianInfo.first_name} ${guardianInfo.last_name}`}
                         />
                         <DetailItem 
                           label="Tipo de Relación" 
                           value={guardianInfo.relationship_type}
                         />
                         <DetailItem 
                           label="Email" 
                           value={guardianInfo.email || 'No especificado'}
                         />
                         <DetailItem 
                           label="Teléfono" 
                           value={guardianInfo.phone || 'No especificado'}
                         />
                       </div>
                     </div>
                   )}

                   {/* Payment Info */}
                   <div className="col-span-2 p-4 bg-gray-50 dark:bg-dark-hover rounded-lg">
                     <h3 className="text-sm font-medium text-gray-900 dark:text-white mb-3">
                       Información del Pago
                     </h3>
                     <div className="grid grid-cols-2 gap-4">
                   <DetailItem 
                     label="Monto" 
                     value={`$${payment.amount.toLocaleString()}`}
                   />
                   <DetailItem 
                     label="Cuota número" 
                     value={payment.numero_cuota || 'No especificado'}
                   />
                   <DetailItem 
                     label="Porcentaje de Beca" 
                     value={payment.porcentaje_beca ? `${payment.porcentaje_beca}%` : 'No especificado'}
                   />
                   <DetailItem 
                     label="Institución Financiera" 
                     value={payment.inst_financiera || 'No especificado'}
                   />
                   <DetailItem 
                     label="Estado" 
                     value={payment.status === 'paid' ? 'Pagado' : payment.status === 'pending' ? 'Pendiente' : payment.status === 'cancelled' ? 'Anulado' : 'Vencido'}
                   />
                   <DetailItem 
                     label="Fecha de Vencimiento" 
                     value={payment.due_date ? format(new Date(payment.due_date), 'dd/MM/yyyy') : 'No especificado'}
                   />
                   <DetailItem 
                     label="Método de Pago" 
                     value={payment.payment_method || 'No especificado'}
                   />
                   <DetailItem 
                     label="Folio Boleta" 
                     value={payment.num_boleta || 'No especificado'}
                   />
                   <DetailItem 
                     label="Movimiento Bancario" 
                     value={payment.mov_bancario || 'No especificado'}
                   />
                   <DetailItem 
                     label="Curso del Estudiante" 
                     value={payment.student?.curso?.nom_curso || 'No asignado'}
                   />
                   {payment.payment_date && (
                     <DetailItem 
                       label="Fecha de Pago" 
                       value={format(new Date(payment.payment_date), 'dd/MM/yyyy')}
                     />
                   )}
                   {payment.notes && (
                     <DetailItem 
                       label="Notas" 
                       value={payment.notes}
                     />
                   )}
                     </div>
                   </div>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end gap-3 p-6 border-t border-gray-100 dark:border-gray-800 shrink-0">
              {isEditing ? (
                <>
                  <button
                    type="button"
                    onClick={() => setIsEditing(false)}
                    disabled={loading}
                    className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-dark-hover rounded-lg transition-colors"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={handleSave}
                    disabled={loading}
                    className="px-4 py-2 text-sm font-medium text-white bg-primary hover:bg-primary-light rounded-lg transition-colors disabled:opacity-50"
                  >
                    {loading ? 'Guardando...' : 'Guardar Cambios'}
                  </button>
                </>
              ) : isRegistering ? (
                <>
                  <button
                    type="button"
                    onClick={() => setIsRegistering(false)}
                    disabled={updateFee.isPending}
                    className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-dark-hover rounded-lg transition-colors"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={handleRegisterPay}
                    disabled={updateFee.isPending}
                    className="px-4 py-2 text-sm font-medium text-white bg-primary hover:bg-primary-light rounded-lg transition-colors disabled:opacity-50"
                  >
                    {updateFee.isPending ? 'Registrando...' : 'Confirmar Pago'}
                  </button>
                </>
              ) : (
                <>
                  {permissions.showDeletePaymentButton && (
                    <button
                      onClick={handleDelete}
                      className="px-4 py-2 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors"
                    >
                      Eliminar
                    </button>
                  )}
                  {payment.status === 'paid' && (
                    <button
                      onClick={handlePrintReceipt}
                      className="px-4 py-2 text-sm font-medium text-white bg-primary hover:bg-primary-light rounded-lg transition-colors"
                    >
                      Imprimir Recibo
                    </button>
                  )}
                  {payment.status === 'paid' && (
                    <button
                      onClick={handleEmailReceipt}
                      disabled={sendingReceipt || !guardianInfo?.email}
                      className="px-4 py-2 text-sm font-medium text-white bg-primary hover:bg-primary-light rounded-lg transition-colors disabled:opacity-50"
                      title={!guardianInfo?.email ? 'Apoderado sin email' : ''}
                    >
                      {sendingReceipt ? 'Enviando…' : 'Enviar Recibo'}
                    </button>
                  )}
                  <button
                    onClick={onClose}
                    className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-dark-hover rounded-lg transition-colors"
                  >
                    Cerrar
                  </button>
                  {permissions.showEditPaymentButton && payment.status !== 'cancelled' && (
                    <button
                      onClick={() => setIsEditing(true)}
                      className="px-4 py-2 text-sm font-medium text-white bg-primary hover:bg-primary-light rounded-lg transition-colors"
                    >
                      Editar Pago
                    </button>
                  )}
                  {/* ASIST: Registrar pago si no está pagado */}
                  {permissions.isAssistant() && ['pending', 'overdue'].includes(payment.status) && (payment.year_academico ?? currentCalendarYear) >= currentCalendarYear && (
                    <button
                      onClick={() => setIsRegistering(true)}
                      className="px-4 py-2 text-sm font-medium text-white bg-primary hover:bg-primary-light rounded-lg transition-colors"
                    >
                      Registrar Pago
                    </button>
                  )}
                </>
              )}
            </div>
          </Card>
        </Dialog.Panel>
      </div>
    </Dialog>
  );
}