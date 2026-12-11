import { Card, CardHeader, CardContent } from '../ui/Card';
import { TableSkeleton } from '../ui/Skeleton';
import { useDashboardSummaryQuery } from '../../hooks/queries/useDashboardSummaryQuery';
import { format } from 'date-fns';

export function DebtorsTable({ academicYear }) {
  const { data: summary, isLoading: loading } = useDashboardSummaryQuery(academicYear);
  const debtors = summary?.topDebtors ?? [];

  return (
    <Card>
      <CardHeader>
        <h2 className="text-gray-900 dark:text-white text-lg font-semibold">
          Top Deudores
        </h2>
      </CardHeader>
      <CardContent>
        {loading ? (
          <TableSkeleton rows={5} cols={2} />
        ) : (
          <div className="space-y-4">
            {debtors.map((debtor) => (
              <div
                key={debtor.student_id}
                className="flex items-center justify-between p-4 rounded-lg bg-gray-50 dark:bg-dark-hover"
              >
                <div>
                  <p className="text-sm font-medium text-gray-900 dark:text-white">
                    {debtor.name}
                  </p>
                  <p className="text-sm text-gray-500 dark:text-gray-400">
                    {debtor.curso || 'Sin curso'} • {debtor.overdueCount} cuota{debtor.overdueCount !== 1 ? 's' : ''} vencida{debtor.overdueCount !== 1 ? 's' : ''}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-sm font-medium text-gray-900 dark:text-white">
                    ${Math.round(debtor.debt).toLocaleString()}
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Último vencimiento: {debtor.lastDueDate ? format(new Date(debtor.lastDueDate), 'dd/MM/yyyy') : 'Sin fecha'}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
