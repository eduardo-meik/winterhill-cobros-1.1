import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Card, CardHeader, CardContent } from '../ui/Card';
import { Button } from '../ui/Button';
import { GuardiansTable } from './GuardiansTable';
import { SearchBar } from './SearchBar';
import { GuardianDetailsModal } from './GuardianDetailsModal';
import { GuardianFormModal } from './GuardianFormModal';
import { supabase } from '../../services/supabase';
import toast from 'react-hot-toast';
import { usePagination } from '../../hooks/usePagination';
import { Pagination } from '../ui/Pagination';
import { ActiveFiltersBar } from '../ui/ActiveFiltersBar';
import { useAcademicYear } from '../../contexts/AcademicYearContext';
import { matchesSearch } from '../../utils/search';

export function GuardiansPage() {
  const [guardians, setGuardians] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedGuardian, setSelectedGuardian] = useState(null);
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [relationshipType, setRelationshipType] = useState('all');
  const debounceRef = useRef(null);
  const { academicYear } = useAcademicYear();

  useEffect(() => {
    fetchGuardians();
  }, []);

  // Debounce search term
  useEffect(() => {
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setDebouncedSearch(searchTerm);
    }, 300);
    return () => clearTimeout(debounceRef.current);
  }, [searchTerm]);

  const isSearching = searchTerm !== debouncedSearch;

  // Memoized filtering — replaces dual state pattern
  const filteredGuardians = useMemo(() => {
    return guardians.filter(guardian => {
      if (relationshipType !== 'all' && guardian.relationship_type !== relationshipType) return false;
      if (!debouncedSearch) return true;

      const fullName = `${guardian.first_name || ''} ${guardian.last_name || ''}`;
      return matchesSearch(debouncedSearch, fullName, guardian.rut);
    });
  }, [guardians, debouncedSearch, relationshipType]);

  const fetchGuardians = async () => {
    try {
      setLoading(true);
      const pageSize = 1000;
      const rows = [];
      const seen = new Set();
      let total = null;
      let start = 0;

      while (true) {
        const { data, error, count } = await supabase
          .from('guardians')
          .select('*', { count: 'exact' })
          .order('last_name', { ascending: true })
          .order('id', { ascending: true })
          .range(start, start + pageSize - 1);

        if (error) throw error;
        if (typeof count !== 'number' || !Array.isArray(data)) {
          throw new Error('No se pudo verificar el total de apoderados');
        }
        if (total !== null && count !== total) {
          throw new Error('Los apoderados cambiaron durante la carga');
        }
        total = count;
        for (const guardian of data) {
          if (!guardian.id || seen.has(guardian.id)) {
            throw new Error('Se detectaron apoderados duplicados durante la carga');
          }
          seen.add(guardian.id);
        }
        rows.push(...data);
        if (rows.length === total) break;
        if (data.length === 0 || rows.length > total) {
          throw new Error('La carga de apoderados está incompleta');
        }
        start += data.length;
      }

      setGuardians(rows);
    } catch (error) {
      toast.error('Error al cargar los apoderados');
      console.error('Error:', error);
      setGuardians([]);
    } finally {
      setLoading(false);
    }
  };

  const {
    currentPage,
    pageSize,
    setPageSize,
    totalPages,
    paginatedItems,
    handlePageChange
  } = usePagination(filteredGuardians);

  const handleCloseDetails = () => {
    setSelectedGuardian(null);
  };

  const handleCloseAddGuardian = () => {
    setIsFormModalOpen(false);
  };

  const handleAddGuardianSuccess = () => {
    setIsFormModalOpen(false);
    fetchGuardians();
    toast.success('Apoderado agregado exitosamente');
  };

  return (
    <main className="flex-1 min-w-0 overflow-auto">
      <div className="max-w-[1440px] mx-auto animate-fade-in">
        <div className="flex flex-wrap items-center justify-between gap-4 p-4">
          <h1 className="text-gray-900 dark:text-white text-2xl md:text-3xl font-bold">Apoderados</h1>
          <Button 
            onClick={() => setIsFormModalOpen(true)}
            className="flex items-center gap-2"
            aria-label="Agregar nuevo apoderado"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            Agregar Apoderado
          </Button>
        </div>

        <div className="p-4">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center gap-4">
                <SearchBar
                  value={searchTerm}
                  onChange={setSearchTerm}
                  isSearching={isSearching}
                  placeholder="Buscar por nombre o RUT del apoderado..."
                  aria-label="Buscar apoderados"
                />
                <div>
                  <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Relación</label>
                  <select
                    value={relationshipType}
                    onChange={(e) => setRelationshipType(e.target.value)}
                    className="w-full px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-dark-hover text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary"
                    aria-label="Filtrar por tipo de relación"
                  >
                    <option value="all">Todos</option>
                    <option value="PADRE">Padre</option>
                    <option value="MADRE">Madre</option>
                    <option value="TUTOR">Tutor</option>
                  </select>
                </div>
              </div>
            </CardHeader>
            <ActiveFiltersBar
              yearLabel={String(academicYear)}
              filters={[
                relationshipType !== 'all' && {
                  key: 'rel',
                  label: 'Relación',
                  value: relationshipType === 'PADRE' ? 'Padre' : relationshipType === 'MADRE' ? 'Madre' : 'Tutor',
                  onRemove: () => setRelationshipType('all'),
                },
              ].filter(Boolean)}
              onClearAll={() => { setSearchTerm(''); setRelationshipType('all'); }}
            />
            <CardContent>
              {loading ? (
                <div className="flex items-center justify-center py-8">
                  <div className="animate-spin rounded-full h-8 w-8 border-t-2 border-b-2 border-primary"></div>
                </div>
              ) : !loading && filteredGuardians.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-8 text-gray-500 dark:text-gray-400">
                  <p>No se encontraron apoderados que coincidan con los filtros.</p>
                  {(searchTerm || relationshipType !== 'all') && (
                    <button
                      onClick={() => {
                        setSearchTerm('');
                        setRelationshipType('all');
                      }}
                      className="mt-2 text-primary hover:text-primary-light"
                    >
                      Limpiar filtros
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <GuardiansTable
                    guardians={paginatedItems}
                    onViewDetails={setSelectedGuardian}
                  />
                  <Pagination
                    currentPage={currentPage}
                    totalPages={totalPages}
                    onPageChange={handlePageChange}
                    totalRecords={filteredGuardians.length}
                    pageSize={pageSize}
                    onPageSizeChange={setPageSize}
                  />
                </>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {selectedGuardian && (
        <GuardianDetailsModal
          guardian={selectedGuardian}
          onClose={() => setSelectedGuardian(null)}
          onSuccess={fetchGuardians}
        />
      )}

      {isFormModalOpen && (
        <GuardianFormModal
          isOpen={isFormModalOpen}
          onClose={handleCloseAddGuardian}
          onSuccess={handleAddGuardianSuccess}
        />
      )}

    </main>
  );
}