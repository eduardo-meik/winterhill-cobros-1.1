import React, { useContext, useEffect, useState, useCallback } from 'react';
import { Dialog } from '@headlessui/react';
import { Card } from '../ui/Card';
import { supabase } from '../../services/supabase';
import toast from 'react-hot-toast';
import { StudentMultiSelect } from './StudentMultiSelect';
import { MergeGuardianModal } from './MergeGuardianModal';
import { AuthContext } from '../../contexts/AuthContext';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import { StudentDetailsModal } from '../students/StudentDetailsModal';
import { isRutFormatValid, formatRut } from '../../utils/rut';
import { useStudentsQuery } from '../../hooks/queries/useStudentsQuery';

const EMPTY_STUDENTS = [];

export function GuardianDetailsModal({ guardian, onClose, onSuccess }) {
  const [guardianData, setGuardianData] = useState(guardian);
  const [showMergeModal, setShowMergeModal] = useState(false);
  const authContext = useContext(AuthContext);
  const canMergeGuardians = String(authContext?.user?.role || '').toLowerCase() === 'admin';
  const [associatedStudents, setAssociatedStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [selectedStudentIds, setSelectedStudentIds] = useState([]);
  const [isDeleting, setIsDeleting] = useState(false);
  const [viewingStudent, setViewingStudent] = useState(null);
  const [editingFieldKey, setEditingFieldKey] = useState(null); // null | 'run' | 'email' | etc.
  const [fieldEditValue, setFieldEditValue] = useState('');
  const [isSavingField, setIsSavingField] = useState(false);
  const [enrollmentStatuses, setEnrollmentStatuses] = useState({}); // { studentId: status }
  const [debtSummary, setDebtSummary] = useState(null); // { studentId: { paid, pending, overdue, total } }
  const navigate = useNavigate();
  const { data: allStudents = EMPTY_STUDENTS } = useStudentsQuery();

  const { register, handleSubmit, formState: { errors }, reset } = useForm({
    defaultValues: guardian
  });

  useEffect(() => {
    if (guardian?.id) {
      fetchAssociatedStudents();
      fetchEnrollmentStatuses();
    }
  }, [guardian?.id, allStudents]);

  const fetchEnrollmentStatuses = async () => {
    if (!guardian?.id) return;
    try {
      const currentYear = new Date().getFullYear();
      const { data: enrollments, error } = await supabase
        .from('enrollments')
        .select(`
          id,
          status,
          enrollment_students ( student_id )
        `)
        .eq('guardian_id', guardian.id)
        .eq('year', currentYear);

      if (error) throw error;

      const statusMap = {};
      (enrollments || []).forEach(e => {
        (e.enrollment_students || []).forEach(es => {
          statusMap[es.student_id] = e.status;
        });
      });
      setEnrollmentStatuses(statusMap);
    } catch (err) {
      console.error('Error fetching enrollment statuses:', err);
    }
  };

  const handleCancel = () => {
    setIsEditing(false);
    reset(guardianData);
  };

  // MJ-02: Fetch debt summary per associated student
  useEffect(() => {
    if (associatedStudents.length === 0) {
      setDebtSummary(null);
      return;
    }
    const fetchDebt = async () => {
      try {
        const studentIds = associatedStudents.map(s => s.id);
        const currentYear = new Date().getFullYear();
        const { data: fees, error } = await supabase
          .from('fee')
          .select('student_id, amount, status, due_date')
          .in('student_id', studentIds)
          .eq('year_academico', currentYear);

        if (error) throw error;

        const summary = {};
        studentIds.forEach(id => {
          summary[id] = { paid: 0, pending: 0, overdue: 0, total: 0 };
        });
        const today = new Date();
        (fees || []).forEach(f => {
          if (f.status === 'cancelled') return;
          const sid = f.student_id;
          if (!summary[sid]) summary[sid] = { paid: 0, pending: 0, overdue: 0, total: 0 };
          const amt = Number(f.amount) || 0;
          summary[sid].total += amt;
          if (f.status === 'paid') {
            summary[sid].paid += amt;
          } else if (new Date(f.due_date) < today) {
            summary[sid].overdue += amt;
          } else {
            summary[sid].pending += amt;
          }
        });
        setDebtSummary(summary);
      } catch (err) {
        console.error('Error fetching debt summary:', err);
      }
    };
    fetchDebt();
  }, [associatedStudents]);

  const onSubmit = async (data) => {
    try {
      setIsSaving(true);
      const { error } = await supabase
        .from('guardians')
        .update({
          first_name: data.first_name,
          last_name: data.last_name,
          run: data.run,
          email: data.email,
          phone: data.phone,
          address: data.address,
          comuna: data.comuna,
          relationship_type: data.relationship_type,
          updated_at: new Date().toISOString()
        })
        .eq('id', guardian.id);

      if (error) throw error;

      const { data: existingAssociations, error: fetchError } = await supabase
        .from('student_guardian')
        .select('student_id')
        .eq('guardian_id', guardian.id);
        
      if (fetchError) throw fetchError;
      
      const existingStudentIds = existingAssociations.map(a => a.student_id);
      const studentIdsToRemove = existingStudentIds.filter(id => !selectedStudentIds.includes(id));
      const studentIdsToAdd = selectedStudentIds.filter(id => !existingStudentIds.includes(id));
      
      if (studentIdsToRemove.length > 0) {
        const { error: deleteError } = await supabase
          .from('student_guardian')
          .delete()
          .eq('guardian_id', guardian.id)
          .in('student_id', studentIdsToRemove);

        if (deleteError) {
          console.error('Error removing student associations:', deleteError);
          toast.error('Error al actualizar algunas asociaciones de estudiantes');
        }
      }
      
      if (studentIdsToAdd.length > 0) {
        const { error: insertError } = await supabase
          .from('student_guardian')
          .insert(
            studentIdsToAdd.map(studentId => ({
              student_id: studentId,
              guardian_id: guardian.id
            }))
          );

        if (insertError) {
          console.error('Error adding student associations:', insertError);
          toast.error('Error al añadir algunas asociaciones de estudiantes');
        }
      }

      toast.success('Apoderado actualizado exitosamente');
      setGuardianData(prev => ({ ...prev, ...data }));
      setIsEditing(false);
      fetchAssociatedStudents();
      onSuccess?.();
    } catch (error) {
      console.error('Error:', error);
      toast.error('Error al actualizar el apoderado');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    const confirmed = window.confirm(`¿Estás seguro de que deseas eliminar al apoderado ${guardianData.first_name} ${guardianData.last_name}?`);
    if (!confirmed) return;

    try {
      setIsDeleting(true);
      const { error } = await supabase
        .from('guardians')
        .delete()
        .eq('id', guardian.id);

      if (error) throw error;

      toast.success('Apoderado eliminado exitosamente');
      onSuccess?.();
      onClose();
    } catch (error) {
      console.error('Error:', error);
      toast.error('Error al eliminar el apoderado');
    } finally {
      setIsDeleting(false);
    }
  };

  const fetchAssociatedStudents = async () => {
    if (!guardian?.id) return;

    try {
      setLoading(true);
      
      const { data: associations, error: associationsError } = await supabase
        .from('student_guardian')
        .select('student_id')
        .eq('guardian_id', guardian.id);

      if (associationsError) throw associationsError;
      
      if (!associations || associations.length === 0) {
        setAssociatedStudents([]);
        setSelectedStudentIds([]);
        setLoading(false);
        return;
      }

      const studentIds = associations.map(a => a.student_id);
      
      // Use cached students from shared hook instead of separate fetches
      const processedStudents = allStudents
        .filter(s => studentIds.includes(s.id))
        .map(student => ({
          id: student.id,
          whole_name: student.whole_name || `${student.first_name || ''} ${student.apellido_paterno || ''} ${student.apellido_materno || ''}`.trim(),
          run: student.run || null,
          nom_curso: student.curso?.nom_curso || 'Sin curso asignado'
        }));
      
      setAssociatedStudents(processedStudents);
      setSelectedStudentIds(studentIds);
    } catch (error) {
      console.error('Error fetching associated students:', error);
      toast.error('Error al cargar los estudiantes asociados');
    } finally {
      setLoading(false);
    }
  };

  const handleFieldEditClick = (fieldKey, currentValue) => {
    setEditingFieldKey(fieldKey);
    setFieldEditValue(currentValue || '');
    // If the main form is in edit mode, cancel it to avoid conflicts
    if (isEditing) {
      setIsEditing(false);
    }
  };

  const handleFieldCancel = () => {
    setEditingFieldKey(null);
    setFieldEditValue('');
  };

  const handleFieldSave = async (fieldKey) => {
    // Basic validation for empty required fields during inline edit
    const requiredFields = ['run', 'email', 'phone', 'relationship_type'];
    if (requiredFields.includes(fieldKey) && !fieldEditValue.trim()) {
      toast.error(`El campo ${label.toLowerCase()} es requerido.`);
      return;
    }
    if (fieldKey === 'run' && !isRutFormatValid(fieldEditValue)) {
      toast.error('Formato de RUT inválido');
      return;
    }
    if (fieldKey === 'email' && !/^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(fieldEditValue)) {
      toast.error('Email inválido');
      return;
    }
    if (fieldKey === 'phone' && !/^[0-9+\\-\\s()]+$/.test(fieldEditValue)) {
        toast.error('Formato de teléfono inválido');
        return;
    }


    // Prevent saving if value hasn't changed
    if (fieldEditValue === (guardianData[fieldKey] || '')) {
      handleFieldCancel();
      return;
    }

    setIsSavingField(true);
    try {
      const updateData = { [fieldKey]: fieldEditValue };
      
      const { error } = await supabase
        .from('guardians')
        .update(updateData)
        .eq('id', guardian.id);

      if (error) throw error;

      toast.success(`${fieldKey.replace(/_/g, ' ')} actualizado exitosamente.`);
      setGuardianData(prev => ({ ...prev, ...updateData }));
      onSuccess?.(); 
      handleFieldCancel();
    } catch (error) {
      console.error(`Error updating ${fieldKey}:`, error);
      toast.error(`Error al actualizar ${fieldKey.replace(/_/g, ' ')}.`);
    } finally {
      setIsSavingField(false);
    }
  };
  
  const renderDetailItem = (label, fieldKey, value, inputType = 'text', options = []) => {
    const isCurrentlyEditingThisField = editingFieldKey === fieldKey;

    if (isCurrentlyEditingThisField) {
      return (
        <div className="space-y-1 col-span-2 sm:col-span-1">
          <label htmlFor={fieldKey} className="text-sm text-gray-500 dark:text-gray-400 block mb-1">{label}</label>
          <div className="flex items-center gap-2">
            {inputType === 'select' ? (
              <select
                id={fieldKey}
                value={fieldEditValue}
                onChange={(e) => setFieldEditValue(e.target.value)}
                className="w-full px-3 py-1.5 rounded-md border border-primary dark:border-primary bg-white dark:bg-dark-input text-gray-900 dark:text-white focus:ring-1 focus:ring-primary"
              >
                {options.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
              </select>
            ) : (
              <input
                id={fieldKey}
                type={inputType}
                value={fieldEditValue}
                onChange={(e) => {
                  const newValue = fieldKey === 'run' ? formatRut(e.target.value) : e.target.value;
                  setFieldEditValue(newValue);
                }}
                className="w-full px-3 py-1.5 rounded-md border border-primary dark:border-primary bg-white dark:bg-dark-input text-gray-900 dark:text-white focus:ring-1 focus:ring-primary"
                autoFocus
              />
            )}
            <button onClick={() => handleFieldSave(fieldKey)} disabled={isSavingField} aria-label="Guardar campo" className="p-1 text-green-500 hover:text-green-700 disabled:opacity-50">
              {isSavingField ? 
                <svg className="animate-spin h-5 w-5 text-primary" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                </svg>
                :
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
              }
            </button>
            <button onClick={handleFieldCancel} disabled={isSavingField} aria-label="Cancelar edición" className="p-1 text-red-500 hover:text-red-700 disabled:opacity-50">
              <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="space-y-1 col-span-2 sm:col-span-1 group">
        <dt className="text-sm text-gray-500 dark:text-gray-400">{label}</dt>
        <dd className="text-sm font-medium text-gray-900 dark:text-white flex items-center justify-between">
          <span>{value || 'No especificado'}</span>
          {!isEditing && ( // Show pencil only if not in full edit mode AND no other field is being inline-edited
            <button
              onClick={() => handleFieldEditClick(fieldKey, value)}
              disabled={editingFieldKey !== null && editingFieldKey !== fieldKey} // Disable if another field is being edited
              className="p-1 text-gray-400 hover:text-primary opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity disabled:opacity-30 disabled:cursor-not-allowed"
              aria-label={`Editar ${label}`}
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" /></svg>
            </button>
          )}
        </dd>
      </div>
    );
  };

  const enhancedOnClose = () => {
    handleFieldCancel(); 
    onClose();
  };

  const handleMainEditClick = () => {
    handleFieldCancel(); 
    reset(guardian); // Reset form with current guardian data
    setIsEditing(true);
  };
  
  const handleMainCancelClick = () => {
    handleFieldCancel();
    setIsEditing(false);
    reset(guardian); // Reset form state if any changes were made and not saved
  };

  if (!guardian) return null;

  return (
    <Dialog
      open={true}
      onClose={onClose}
      className="relative z-50"
    >
      <div className="fixed inset-0 bg-black/20 dark:bg-black/40" aria-hidden="true" />

      <div className="fixed inset-0 flex items-center justify-center p-4">
        <Dialog.Panel className="w-full max-w-2xl flex flex-col max-h-[90vh]">
          <Card className="flex flex-col flex-1 overflow-hidden">
            {/* Header */}
            <div className="flex items-center justify-between p-6 border-b border-gray-100 dark:border-gray-800 shrink-0">
              <div>
                <Dialog.Title className="text-lg font-semibold text-gray-900 dark:text-white">
                  {guardianData.first_name} {guardianData.last_name}
                </Dialog.Title>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  {guardianData.relationship_type} • RUT: {guardianData.run || 'No especificado'}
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

            {/* Content */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {isEditing ? (
                <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
                  <div className="grid grid-cols-2 gap-6">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        Nombres *
                      </label>
                      <input
                        type="text"
                        {...register('first_name', { 
                          required: 'Este campo es requerido',
                          pattern: {
                            value: /^[A-Za-zÀ-ÿ\s]+$/,
                            message: 'Solo se permiten letras'
                          }
                        })}
                        className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-hover text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      />
                      {errors.first_name && (
                        <p className="mt-1 text-sm text-red-600 dark:text-red-400">{errors.first_name.message}</p>
                      )}
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        Apellidos *
                      </label>
                      <input
                        type="text"
                        {...register('last_name', { 
                          required: 'Este campo es requerido',
                          pattern: {
                            value: /^[A-Za-zÀ-ÿ\s]+$/,
                            message: 'Solo se permiten letras'
                          }
                        })}
                        className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-hover text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      />
                      {errors.last_name && (
                        <p className="mt-1 text-sm text-red-600 dark:text-red-400">{errors.last_name.message}</p>
                      )}
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        RUT *
                      </label>
                      {(() => {
                        const { onChange, ...rest } = register('run', { 
                          required: 'Este campo es requerido',
                          validate: {
                            validRut: value => isRutFormatValid(value) || 'Formato de RUT inválido',
                          },
                        });
                        return (
                          <input
                            type="text"
                            {...rest}
                            onChange={(e) => {
                              e.target.value = formatRut(e.target.value);
                              onChange(e);
                            }}
                            className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-hover text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary"
                          />
                        );
                      })()}
                      {errors.run && (
                        <p className="mt-1 text-sm text-red-600 dark:text-red-400">{errors.run.message}</p>
                      )}
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        Teléfono *
                      </label>
                      <input
                        type="tel"
                        {...register('phone', { 
                          required: 'Este campo es requerido',
                          pattern: {
                            value: /^[0-9+\-\s()]+$/,
                            message: 'Formato de teléfono inválido'
                          }
                        })}
                        className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-hover text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      />
                      {errors.phone && (
                        <p className="mt-1 text-sm text-red-600 dark:text-red-400">{errors.phone.message}</p>
                      )}
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        Email *
                      </label>
                      <input
                        type="email"
                        {...register('email', {
                          required: 'Este campo es requerido',
                          pattern: {
                            value: /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i,
                            message: 'Email inválido'
                          }
                        })}
                        className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-hover text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      />
                      {errors.email && (
                        <p className="mt-1 text-sm text-red-600 dark:text-red-400">{errors.email.message}</p>
                      )}
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        Dirección
                      </label>
                      <input
                        type="text"
                        {...register('address')}
                        className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-hover text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        Comuna
                      </label>
                      <input
                        type="text"
                        {...register('comuna')}
                        className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-hover text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        Tipo de Relación *
                      </label>
                      <select
                        {...register('relationship_type', { required: 'Este campo es requerido' })}
                        className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-hover text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      >
                        <option value="">Seleccionar tipo</option>
                        <option value="PADRE">PADRE</option>
                        <option value="MADRE">MADRE</option>
                        <option value="TUTOR">TUTOR</option>
                      </select>
                      {errors.relationship_type && (
                        <p className="mt-1 text-sm text-red-600 dark:text-red-400">{errors.relationship_type.message}</p>
                      )}
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        Tipo de Apoderado *
                      </label>
                      <select
                        {...register('tipo_apoderado', { required: 'Este campo es requerido' })}
                        className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-hover text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      >
                        <option value="">Seleccionar tipo</option>
                        <option value="ECONOMICO">ECONOMICO</option>
                        <option value="PEDAGOGICO">PEDAGOGICO</option>
                        <option value="AMBOS">AMBOS</option>
                        <option value="RESPONSABLE">RESPONSABLE</option>
                      </select>
                      {errors.tipo_apoderado && (
                        <p className="mt-1 text-sm text-red-600 dark:text-red-400">{errors.tipo_apoderado.message}</p>
                      )}
                    </div>

                    <div className="col-span-2">
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        Estudiantes Asociados
                      </label>
                      <StudentMultiSelect
                        selectedIds={selectedStudentIds}
                        onChange={setSelectedStudentIds}
                      />
                    </div>
                  </div>
                </form>
              ) : (
                <>
                <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
                  {renderDetailItem('RUT', 'run', guardianData.run)}
                  {renderDetailItem('Email', 'email', guardianData.email, 'email')}
                  {renderDetailItem('Teléfono', 'phone', guardianData.phone, 'tel')}
                  {renderDetailItem('Dirección', 'address', guardianData.address)}
                  {renderDetailItem('Comuna', 'comuna', guardianData.comuna)}
                  {renderDetailItem('Tipo de Relación', 'relationship_type', guardianData.relationship_type, 'select', [
                    { value: '', label: 'Seleccionar tipo' },
                    { value: 'PADRE', label: 'PADRE' },
                    { value: 'MADRE', label: 'MADRE' },
                    { value: 'TUTOR', label: 'TUTOR' },
                  ])}
                  {renderDetailItem('Tipo de Apoderado', 'tipo_apoderado', guardianData.tipo_apoderado, 'select', [
                    { value: '', label: 'Seleccionar tipo' },
                    { value: 'ECONOMICO', label: 'ECONOMICO' },
                    { value: 'PEDAGOGICO', label: 'PEDAGOGICO' },
                    { value: 'AMBOS', label: 'AMBOS' },
                    { value: 'RESPONSABLE', label: 'RESPONSABLE' },
                  ])}
                </dl>

                {/* BG-03 + BG-04: Estudiantes Asociados section in view mode */}
                {associatedStudents.length > 0 && (
                  <div className="mt-6 pt-4 border-t border-gray-100 dark:border-gray-800">
                    <h4 className="text-sm font-semibold text-gray-900 dark:text-white mb-3">
                      Estudiantes Asociados ({associatedStudents.length})
                    </h4>
                    <div className="space-y-2">
                      {associatedStudents.map(student => (
                        <div
                          key={student.id}
                          className="flex items-center justify-between p-3 rounded-lg bg-gray-50 dark:bg-dark-hover"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-gray-900 dark:text-white truncate">
                              {student.whole_name}
                            </p>
                            <p className="text-xs text-gray-500 dark:text-gray-400">
                              {student.run ? `RUT: ${student.run} • ` : ''}{student.nom_curso}
                            </p>
                            {(() => {
                              const status = enrollmentStatuses[student.id];
                              const currentYear = new Date().getFullYear();
                              if (status === 'completed') return (
                                <span className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400">
                                  <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
                                  Matrícula {currentYear}
                                </span>
                              );
                              if (status === 'pending' || status === 'draft') return (
                                <span className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-400">
                                  <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                                  Matrícula {currentYear} pendiente
                                </span>
                              );
                              return (
                                <span className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400">
                                  <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                                  Sin matrícula {currentYear}
                                </span>
                              );
                            })()}
                          </div>
                          <button
                            type="button"
                            onClick={() => setViewingStudent(student)}
                            disabled={editingFieldKey !== null}
                            className="ml-2 p-1.5 text-gray-400 hover:text-primary dark:hover:text-primary-light rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors disabled:opacity-50"
                            title="Ver detalle del estudiante"
                          >
                            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                              <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                              <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                            </svg>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {/* MJ-02: Detalle de deuda por estudiante */}
                {debtSummary && associatedStudents.length > 0 && (
                  <div className="mt-6 pt-4 border-t border-gray-100 dark:border-gray-800">
                    <h4 className="text-sm font-semibold text-gray-900 dark:text-white mb-3">
                      Resumen de Deuda {new Date().getFullYear()}
                    </h4>
                    <div className="space-y-2">
                      {associatedStudents.map(student => {
                        const d = debtSummary[student.id];
                        if (!d || d.total === 0) return null;
                        const fmt = (n) => `$${n.toLocaleString('es-CL')}`;
                        return (
                          <div key={`debt-${student.id}`} className="p-3 rounded-lg bg-gray-50 dark:bg-dark-hover">
                            <p className="text-sm font-medium text-gray-900 dark:text-white mb-2">{student.whole_name}</p>
                            <div className="grid grid-cols-3 gap-2 text-xs">
                              <div className="text-center p-1.5 rounded bg-green-50 dark:bg-green-900/20">
                                <p className="text-green-700 dark:text-green-400 font-semibold">{fmt(d.paid)}</p>
                                <p className="text-green-600 dark:text-green-500">Pagado</p>
                              </div>
                              <div className="text-center p-1.5 rounded bg-yellow-50 dark:bg-yellow-900/20">
                                <p className="text-yellow-700 dark:text-yellow-400 font-semibold">{fmt(d.pending)}</p>
                                <p className="text-yellow-600 dark:text-yellow-500">Pendiente</p>
                              </div>
                              <div className="text-center p-1.5 rounded bg-red-50 dark:bg-red-900/20">
                                <p className="text-red-700 dark:text-red-400 font-semibold">{fmt(d.overdue)}</p>
                                <p className="text-red-600 dark:text-red-500">Vencido</p>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
                </>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end gap-3 p-6 border-t border-gray-100 dark:border-gray-800 shrink-0">
              {isEditing ? (
                <>
                  <button
                    type="button"
                    onClick={handleMainCancelClick} // Use new handler
                    className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-dark-hover rounded-lg transition-colors"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    onClick={handleSubmit(onSubmit)}
                    disabled={isSaving}
                    className="px-4 py-2 text-sm font-medium text-white bg-primary hover:bg-primary-light rounded-lg transition-colors disabled:opacity-50"
                  >
                    {isSaving ? 'Guardando...' : 'Guardar Cambios'}
                  </button>
                </>
              ) : (
                <>
                  {canMergeGuardians && (
                    <button
                      type="button"
                      onClick={() => setShowMergeModal(true)}
                      disabled={isDeleting || editingFieldKey !== null}
                      className="px-4 py-2 text-sm font-medium text-amber-800 bg-amber-100 hover:bg-amber-200 dark:bg-amber-900/30 dark:text-amber-200 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      Fusionar duplicado
                    </button>
                  )}
                  <button
                    onClick={handleDelete} 
                    disabled={isDeleting || editingFieldKey !== null} // Disable if inline editing
                    className="px-4 py-2 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isDeleting ? 'Eliminando...' : 'Eliminar'}
                  </button>
                  <button
                    onClick={enhancedOnClose} // Use new handler
                    disabled={editingFieldKey !== null} // Disable if inline editing
                    className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-dark-hover rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Cerrar
                  </button>
                  <button
                    onClick={handleMainEditClick} // Use new handler
                    disabled={editingFieldKey !== null} // Disable if inline editing
                    className="px-4 py-2 text-sm font-medium text-white bg-primary hover:bg-primary-light rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Editar Apoderado
                  </button>
                </>
              )}
            </div>
          </Card>
        </Dialog.Panel>
      </div>

      {/* Student Details Modal */}
      {viewingStudent && (
        <StudentDetailsModal 
          student={viewingStudent}
          onClose={() => {
            handleFieldCancel(); // Cancel inline edit if user opens another modal
            setViewingStudent(null);
          }}
          onSuccess={() => {
            setViewingStudent(null);
            fetchAssociatedStudents(); // Refresh student list
            onSuccess(); // Propagate success to refresh guardian if student change affects it
          }}
        />
      )}

      {showMergeModal && (
        <MergeGuardianModal
          guardian={guardianData}
          onClose={() => setShowMergeModal(false)}
          onMerged={() => {
            setShowMergeModal(false);
            fetchAssociatedStudents();
            fetchEnrollmentStatuses();
            onSuccess?.();
          }}
        />
      )}
    </Dialog>
  );
}