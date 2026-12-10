ALTER TABLE public.fee DROP CONSTRAINT IF EXISTS fee_status_check;
ALTER TABLE public.fee ADD CONSTRAINT fee_status_check
  CHECK (lower(status) IN ('paid', 'pending', 'overdue', 'cancelled'));
