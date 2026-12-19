import React, { useMemo, useState } from 'react';
import { Dialog } from '@headlessui/react';
import toast from 'react-hot-toast';
import { Card } from '../ui/Card';
import { supabase } from '../../services/supabase';
import { friendlyError } from '../../utils/friendlyError';
import { matchesSearch } from '../../utils/search';
import { useGuardiansQuery } from '../../hooks/queries/useGuardiansQuery';

const displayName = (guardian) => `${guardian?.first_name || ''} ${guardian?.last_name || ''}`.trim();

/**
 * Fusiona una ficha duplicada de apoderado en la ficha abierta.
 * La ficha actual se conserva; la elegida se elimina tras traspasarle
 * estudiantes, cuotas, matrículas y encuestas al apoderado conservado.
 */
export function MergeGuardianModal({ guardian, onClose, onMerged }) {
  const { data: guardians = [], isLoading } = useGuardiansQuery();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(null);
  const [isMerging, setIsMerging] = useState(false);
  const [error, setError] = useState('');

  const term = search.trim();
  const candidates = useMemo(() => {
    if (!term) return [];
    return guardians
      .filter((g) => g?.id && g.id !== guardian?.id)
      .filter((g) => matchesSearch(term, displayName(g), g.run, g.email))
      .slice(0, 8);
  }, [guardians, guardian?.id, term]);

  const handleMerge = async () => {
    if (!selected || !guardian?.id || isMerging) return;
    setIsMerging(true);
    setError('');
    try {
      const { data, error: rpcError } = await supabase.rpc('merge_guardians', {
        p_keep: guardian.id,
        p_merge: selected.id,
      });
      if (rpcError) throw rpcError;
      toast.success('Apoderados fusionados: la ficha duplicada fue eliminada.');
      onMerged?.(data);
      onClose?.();
    } catch (err) {
      const message = friendlyError(err, 'No se pudieron fusionar los apoderados. Intente nuevamente.');
      setError(message);
      toast.error(message);
    } finally {
      setIsMerging(false);
    }
  };

  return (
    <Dialog open={true} onClose={isMerging ? () => {} : onClose} className="relative z-50">
      <div className="fixed inset-0 bg-black/20 dark:bg-black/40" aria-hidden="true" />
      <div className="fixed inset-0 flex items-center justify-center p-4">
        <Dialog.Panel className="w-full max-w-xl flex flex-col max-h-[90vh]">
          <Card className="flex flex-col flex-1 overflow-hidden">
            <div className="flex items-center justify-between p-6 border-b border-gray-100 dark:border-gray-800 shrink-0">
              <Dialog.Title className="text-lg font-semibold text-gray-900 dark:text-white">
                Fusionar apoderado duplicado
              </Dialog.Title>
              <button
                type="button"
                onClick={onClose}
                disabled={isMerging}
                aria-label="Cerrar"
                className="p-2 text-gray-400 hover:text-gray-500 dark:hover:text-gray-300 disabled:opacity-50"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              <p className="text-sm text-gray-600 dark:text-gray-300">
                Se conservará esta ficha: <strong>{displayName(guardian)}</strong>
                {guardian?.run ? ` — RUN ${guardian.run}` : ''}. La ficha duplicada que elijas se eliminará y sus
                estudiantes, cuotas, matrículas y encuestas pasarán a esta ficha. Si ambos tienen matrícula
                del mismo año, se fusionan en una sola.
              </p>

              <div>
                <label htmlFor="merge-guardian-search" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Buscar ficha duplicada
                </label>
                <input
                  id="merge-guardian-search"
                  type="search"
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setSelected(null); setError(''); }}
                  disabled={isMerging}
                  placeholder="Nombre, RUT o email"
                  className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-hover text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary"
                />
              </div>

              {error && (
                <div role="alert" className="rounded-lg border border-red-200 dark:border-red-700 bg-red-50 dark:bg-red-900/30 p-3 text-sm text-red-800 dark:text-red-200">
                  {error}
                </div>
              )}

              {isLoading && <p className="text-sm text-gray-500 dark:text-gray-400">Cargando apoderados...</p>}

              {!isLoading && !term && (
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  Escribe nombre, RUT o email para encontrar la ficha duplicada.
                </p>
              )}

              {!isLoading && term && candidates.length === 0 && (
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  No se encontraron otros apoderados que coincidan con la búsqueda.
                </p>
              )}

              {candidates.length > 0 && (
                <ul aria-label="Apoderados encontrados" className="space-y-2">
                  {candidates.map((g) => {
                    const isSelected = selected?.id === g.id;
                    return (
                      <li key={g.id}>
                        <button
                          type="button"
                          aria-pressed={isSelected}
                          disabled={isMerging}
                          onClick={() => { setSelected(g); setError(''); }}
                          className={`w-full text-left px-3 py-2 rounded-lg border transition-colors ${
                            isSelected
                              ? 'border-primary bg-primary/10 dark:bg-primary/20'
                              : 'border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-dark-hover'
                          }`}
                        >
                          <span className="block text-sm font-medium text-gray-900 dark:text-white">
                            {displayName(g)} — RUN {g.run || 'sin RUT'}
                          </span>
                          {g.email && (
                            <span className="block text-xs text-gray-500 dark:text-gray-400">{g.email}</span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}

              {selected && (
                <div role="status" className="rounded-lg border border-amber-200 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/30 p-3 text-sm text-amber-900 dark:text-amber-200">
                  Se eliminará la ficha de <strong>{displayName(selected)}</strong>
                  {selected.run ? ` — RUN ${selected.run}` : ''}. Esta acción no se puede deshacer.
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-3 p-6 border-t border-gray-100 dark:border-gray-800 shrink-0">
              <button
                type="button"
                onClick={onClose}
                disabled={isMerging}
                className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-dark-hover rounded-lg transition-colors disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleMerge}
                disabled={!selected || isMerging}
                className="px-4 py-2 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isMerging ? 'Fusionando...' : 'Fusionar y eliminar duplicado'}
              </button>
            </div>
          </Card>
        </Dialog.Panel>
      </div>
    </Dialog>
  );
}
