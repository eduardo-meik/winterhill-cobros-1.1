import React, { useMemo } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useNavigate } from 'react-router-dom';
import { Button } from './ui/Button';
import { isStaffRole } from '../constants/roles';
import { StatCard } from './dashboard/StatCard';
import { DebtTrendChart } from './dashboard/graphs/DebtTrendChart';
import { DebtDistributionChart } from './dashboard/graphs/DebtDistributionChart';
import { PaymentProjectionChart } from './dashboard/graphs/PaymentProjectionChart';
import { DebtorsTable } from './dashboard/DebtorsTable';
import { YearComparisonChart } from './dashboard/graphs/YearComparisonChart';
import { StatCardSkeleton } from './ui/Skeleton';
import { useFeesQuery } from '../hooks/queries/useFeesQuery';
import { useAcademicYear } from '../contexts/AcademicYearContext';
import { deriveFeeStatus } from '../services/feeService';
import { subMonths } from 'date-fns';

export default function Dashboard() {
  const { user } = useAuth();
  const { academicYear } = useAcademicYear();

  // MJ-04: refetchOnWindowFocus replaces the manual visibilitychange listener
  const { data: fees = [], isLoading: loading, error: feesError } = useFeesQuery(academicYear, {
    refetchOnWindowFocus: 'always',
  });

  const metrics = useMemo(() => {
    if (!fees.length) return { activeDebtors: 0, totalDebt: 0, projectedIncome: 0, delinquencyRate: 0, previousDelinquencyRate: 0 };

    const now = new Date();
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const lastMonth = subMonths(now, 1);

    // Filter fees to the selected academic year. Becas (es_beca) are not debt for
    // the family, same rule the reports use.
    const yearFees = fees.filter(f => f.year_academico === academicYear && f.status !== 'cancelled' && f.es_beca !== true);
    if (!yearFees.length) return { activeDebtors: 0, totalDebt: 0, projectedIncome: 0, delinquencyRate: 0, previousDelinquencyRate: 0 };

    const activeDebtors = new Set(
      yearFees.filter(f => f.status !== 'paid').map(f => f.student_id)
    ).size;

    const totalDebt = yearFees
      .filter(f => f.status !== 'paid')
      .reduce((sum, fee) => sum + parseFloat(fee.amount), 0);

    const projectedIncome = yearFees
      .filter(f => f.status === 'pending')
      .reduce((sum, fee) => sum + parseFloat(fee.amount), 0);

    // El status guardado no avanza a 'overdue', así que la morosidad se deriva de due_date.
    const currentOverdue = yearFees.filter(f => deriveFeeStatus(f, today) === 'overdue').length;
    const previousOverdue = yearFees.filter(f =>
      deriveFeeStatus(f, today) === 'overdue' &&
      new Date(f.due_date) <= lastMonth
    ).length;

    const delinquencyRate = (currentOverdue / yearFees.length) * 100;
    const previousDelinquencyRate = (previousOverdue / yearFees.length) * 100;

    return { activeDebtors, totalDebt, projectedIncome, delinquencyRate, previousDelinquencyRate };
  }, [fees, academicYear]);

  return (
    <main className="flex-1 min-w-0 overflow-auto">
      <div className="max-w-[1440px] mx-auto animate-fade-in">
        <div className="flex flex-wrap justify-between gap-3 p-4">
          <div className="flex items-center gap-3">
            <h1 className="text-gray-900 dark:text-white text-2xl md:text-3xl font-bold">Dashboard</h1>
          </div>
          <DashboardActions />
        </div>
        
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 p-4">
          {loading ? (
            <>
              <StatCardSkeleton />
              <StatCardSkeleton />
              <StatCardSkeleton />
              <StatCardSkeleton />
            </>
          ) : (
            <>
              <StatCard 
                title="Deudores Activos" 
                value={metrics.activeDebtors} 
                icon="users"
              />
              <StatCard 
                title="Deuda Total" 
                value={`$${Math.round(metrics.totalDebt).toLocaleString()}`}
                icon="money"
              />
              <StatCard 
                title="Ingresos Proyectados" 
                value={`$${Math.round(metrics.projectedIncome).toLocaleString()}`}
                icon="chart"
              />
              <StatCard 
                title="Tasa de Morosidad" 
                value={`${metrics.delinquencyRate.toFixed(1)}%`}
                change={`${(metrics.delinquencyRate - metrics.previousDelinquencyRate).toFixed(1)}%`}
                changeType={metrics.delinquencyRate < metrics.previousDelinquencyRate ? 'decrease' : 'increase'}
                icon="alert"
              />
            </>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 p-4">
          <div className="lg:col-span-2 space-y-4">
            <DebtTrendChart academicYear={academicYear} />
            <PaymentProjectionChart academicYear={academicYear} />
            <YearComparisonChart academicYear={academicYear} />
          </div>
          
          <div className="space-y-4">
            <DebtDistributionChart academicYear={academicYear} />
            <DebtorsTable academicYear={academicYear} />
          </div>
        </div>
      </div>
    </main>
  );
}

function DashboardActions() {
  const { user } = useAuth();
  const navigate = useNavigate();
  if (!isStaffRole(user?.role)) return null;
  return (
    <div className="flex items-center gap-2">
      <Button
        variant="primary"
        onClick={() => navigate('/matricula')}
        className="shadow-sm"
        title="Ir al asistente de matrícula"
      >
        📝 Ir a Matrícula
      </Button>
    </div>
  );
}