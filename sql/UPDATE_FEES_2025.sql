-- =============================================================================
-- UPDATE / INSERT fees for year 2025
-- =============================================================================
-- - Looks up student UUIDs by RUN (removing dots for comparison)
-- - Looks up guardian_id from student_guardian (primary guardian)
-- - Uses owner_id from the students table
-- - UPSERT: inserts new fees, updates existing ones (amount, status, payment_date, notes)
--   but preserves other existing fields (payment_method, enrollment_id, meta, etc.)
-- - payment_date = due_date for all paid fees
-- - For students with only cuota 1 and 10 specified: generates all 10 cuotas
-- - For student 22767771-6: single cuota (CONTADO) with full annual amount
-- =============================================================================

BEGIN;

-- Step 1: Build all fee data with RUN lookups and cuota generation
WITH fee_source(run_clean, amount, numero_cuota, due_date, year_academico, notes) AS (
  VALUES
    -- =============================================
    -- 2 Medio A — 10 cuotas — All explicitly listed
    -- =============================================

    -- 23286265-3 (NADIA UMAÑA GONZALEZ)
    ('23286265-3', 128532::numeric, 1,  '2025-03-05'::date, 2025, '2 Medio A - Cuota 1/10'),
    ('23286265-3', 128532, 2,  '2025-04-05'::date, 2025, '2 Medio A - Cuota 2/10'),
    ('23286265-3', 128532, 3,  '2025-05-05'::date, 2025, '2 Medio A - Cuota 3/10'),
    ('23286265-3', 128532, 4,  '2025-06-05'::date, 2025, '2 Medio A - Cuota 4/10'),
    ('23286265-3', 128532, 5,  '2025-07-05'::date, 2025, '2 Medio A - Cuota 5/10'),
    ('23286265-3', 128532, 6,  '2025-08-05'::date, 2025, '2 Medio A - Cuota 6/10'),
    ('23286265-3', 128532, 7,  '2025-09-05'::date, 2025, '2 Medio A - Cuota 7/10'),
    ('23286265-3', 128532, 8,  '2025-10-05'::date, 2025, '2 Medio A - Cuota 8/10'),
    ('23286265-3', 128532, 9,  '2025-11-05'::date, 2025, '2 Medio A - Cuota 9/10'),
    ('23286265-3', 128532, 10, '2025-12-05'::date, 2025, '2 Medio A - Cuota 10/10'),

    -- 23205714-9
    ('23205714-9', 128532, 1,  '2025-03-05'::date, 2025, '2 Medio A - Cuota 1/10'),
    ('23205714-9', 128532, 2,  '2025-04-05'::date, 2025, '2 Medio A - Cuota 2/10'),
    ('23205714-9', 128532, 3,  '2025-05-05'::date, 2025, '2 Medio A - Cuota 3/10'),
    ('23205714-9', 128532, 4,  '2025-06-05'::date, 2025, '2 Medio A - Cuota 4/10'),
    ('23205714-9', 128532, 5,  '2025-07-05'::date, 2025, '2 Medio A - Cuota 5/10'),
    ('23205714-9', 128532, 6,  '2025-08-05'::date, 2025, '2 Medio A - Cuota 6/10'),
    ('23205714-9', 128532, 7,  '2025-09-05'::date, 2025, '2 Medio A - Cuota 7/10'),
    ('23205714-9', 128532, 8,  '2025-10-05'::date, 2025, '2 Medio A - Cuota 8/10'),
    ('23205714-9', 128532, 9,  '2025-11-05'::date, 2025, '2 Medio A - Cuota 9/10'),
    ('23205714-9', 128532, 10, '2025-12-05'::date, 2025, '2 Medio A - Cuota 10/10'),

    -- 23252188-0
    ('23252188-0', 128532, 1,  '2025-03-05'::date, 2025, '2 Medio A - Cuota 1/10'),
    ('23252188-0', 128532, 2,  '2025-04-05'::date, 2025, '2 Medio A - Cuota 2/10'),
    ('23252188-0', 128532, 3,  '2025-05-05'::date, 2025, '2 Medio A - Cuota 3/10'),
    ('23252188-0', 128532, 4,  '2025-06-05'::date, 2025, '2 Medio A - Cuota 4/10'),
    ('23252188-0', 128532, 5,  '2025-07-05'::date, 2025, '2 Medio A - Cuota 5/10'),
    ('23252188-0', 128532, 6,  '2025-08-05'::date, 2025, '2 Medio A - Cuota 6/10'),
    ('23252188-0', 128532, 7,  '2025-09-05'::date, 2025, '2 Medio A - Cuota 7/10'),
    ('23252188-0', 128532, 8,  '2025-10-05'::date, 2025, '2 Medio A - Cuota 8/10'),
    ('23252188-0', 128532, 9,  '2025-11-05'::date, 2025, '2 Medio A - Cuota 9/10'),
    ('23252188-0', 128532, 10, '2025-12-05'::date, 2025, '2 Medio A - Cuota 10/10'),

    -- 23111722-9
    ('23111722-9', 128532, 1,  '2025-03-05'::date, 2025, '2 Medio A - Cuota 1/10'),
    ('23111722-9', 128532, 2,  '2025-04-05'::date, 2025, '2 Medio A - Cuota 2/10'),
    ('23111722-9', 128532, 3,  '2025-05-05'::date, 2025, '2 Medio A - Cuota 3/10'),
    ('23111722-9', 128532, 4,  '2025-06-05'::date, 2025, '2 Medio A - Cuota 4/10'),
    ('23111722-9', 128532, 5,  '2025-07-05'::date, 2025, '2 Medio A - Cuota 5/10'),
    ('23111722-9', 128532, 6,  '2025-08-05'::date, 2025, '2 Medio A - Cuota 6/10'),
    ('23111722-9', 128532, 7,  '2025-09-05'::date, 2025, '2 Medio A - Cuota 7/10'),
    ('23111722-9', 128532, 8,  '2025-10-05'::date, 2025, '2 Medio A - Cuota 8/10'),
    ('23111722-9', 128532, 9,  '2025-11-05'::date, 2025, '2 Medio A - Cuota 9/10'),
    ('23111722-9', 128532, 10, '2025-12-05'::date, 2025, '2 Medio A - Cuota 10/10'),

    -- 23200888-1
    ('23200888-1', 128532, 1,  '2025-03-05'::date, 2025, '2 Medio A - Cuota 1/10'),
    ('23200888-1', 128532, 2,  '2025-04-05'::date, 2025, '2 Medio A - Cuota 2/10'),
    ('23200888-1', 128532, 3,  '2025-05-05'::date, 2025, '2 Medio A - Cuota 3/10'),
    ('23200888-1', 128532, 4,  '2025-06-05'::date, 2025, '2 Medio A - Cuota 4/10'),
    ('23200888-1', 128532, 5,  '2025-07-05'::date, 2025, '2 Medio A - Cuota 5/10'),
    ('23200888-1', 128532, 6,  '2025-08-05'::date, 2025, '2 Medio A - Cuota 6/10'),
    ('23200888-1', 128532, 7,  '2025-09-05'::date, 2025, '2 Medio A - Cuota 7/10'),
    ('23200888-1', 128532, 8,  '2025-10-05'::date, 2025, '2 Medio A - Cuota 8/10'),
    ('23200888-1', 128532, 9,  '2025-11-05'::date, 2025, '2 Medio A - Cuota 9/10'),
    ('23200888-1', 128532, 10, '2025-12-05'::date, 2025, '2 Medio A - Cuota 10/10'),

    -- =============================================
    -- 2 Medio B — 10 cuotas (only 1 & 10 specified, generating all)
    -- =============================================

    -- 23251961-4
    ('23251961-4', 128532, 1,  '2025-03-05'::date, 2025, '2 Medio B - Cuota 1/10'),
    ('23251961-4', 128532, 2,  '2025-04-05'::date, 2025, '2 Medio B - Cuota 2/10'),
    ('23251961-4', 128532, 3,  '2025-05-05'::date, 2025, '2 Medio B - Cuota 3/10'),
    ('23251961-4', 128532, 4,  '2025-06-05'::date, 2025, '2 Medio B - Cuota 4/10'),
    ('23251961-4', 128532, 5,  '2025-07-05'::date, 2025, '2 Medio B - Cuota 5/10'),
    ('23251961-4', 128532, 6,  '2025-08-05'::date, 2025, '2 Medio B - Cuota 6/10'),
    ('23251961-4', 128532, 7,  '2025-09-05'::date, 2025, '2 Medio B - Cuota 7/10'),
    ('23251961-4', 128532, 8,  '2025-10-05'::date, 2025, '2 Medio B - Cuota 8/10'),
    ('23251961-4', 128532, 9,  '2025-11-05'::date, 2025, '2 Medio B - Cuota 9/10'),
    ('23251961-4', 128532, 10, '2025-12-05'::date, 2025, '2 Medio B - Cuota 10/10'),

    -- 23160195-3
    ('23160195-3', 128532, 1,  '2025-03-05'::date, 2025, '2 Medio B - Cuota 1/10'),
    ('23160195-3', 128532, 2,  '2025-04-05'::date, 2025, '2 Medio B - Cuota 2/10'),
    ('23160195-3', 128532, 3,  '2025-05-05'::date, 2025, '2 Medio B - Cuota 3/10'),
    ('23160195-3', 128532, 4,  '2025-06-05'::date, 2025, '2 Medio B - Cuota 4/10'),
    ('23160195-3', 128532, 5,  '2025-07-05'::date, 2025, '2 Medio B - Cuota 5/10'),
    ('23160195-3', 128532, 6,  '2025-08-05'::date, 2025, '2 Medio B - Cuota 6/10'),
    ('23160195-3', 128532, 7,  '2025-09-05'::date, 2025, '2 Medio B - Cuota 7/10'),
    ('23160195-3', 128532, 8,  '2025-10-05'::date, 2025, '2 Medio B - Cuota 8/10'),
    ('23160195-3', 128532, 9,  '2025-11-05'::date, 2025, '2 Medio B - Cuota 9/10'),
    ('23160195-3', 128532, 10, '2025-12-05'::date, 2025, '2 Medio B - Cuota 10/10'),

    -- =============================================
    -- 3 Medio A — 10 cuotas (only 1 & 10 specified, generating all)
    -- =============================================

    -- 22994477-0
    ('22994477-0', 128532, 1,  '2025-03-05'::date, 2025, '3 Medio A - Cuota 1/10'),
    ('22994477-0', 128532, 2,  '2025-04-05'::date, 2025, '3 Medio A - Cuota 2/10'),
    ('22994477-0', 128532, 3,  '2025-05-05'::date, 2025, '3 Medio A - Cuota 3/10'),
    ('22994477-0', 128532, 4,  '2025-06-05'::date, 2025, '3 Medio A - Cuota 4/10'),
    ('22994477-0', 128532, 5,  '2025-07-05'::date, 2025, '3 Medio A - Cuota 5/10'),
    ('22994477-0', 128532, 6,  '2025-08-05'::date, 2025, '3 Medio A - Cuota 6/10'),
    ('22994477-0', 128532, 7,  '2025-09-05'::date, 2025, '3 Medio A - Cuota 7/10'),
    ('22994477-0', 128532, 8,  '2025-10-05'::date, 2025, '3 Medio A - Cuota 8/10'),
    ('22994477-0', 128532, 9,  '2025-11-05'::date, 2025, '3 Medio A - Cuota 9/10'),
    ('22994477-0', 128532, 10, '2025-12-05'::date, 2025, '3 Medio A - Cuota 10/10'),

    -- 22918982-4
    ('22918982-4', 128532, 1,  '2025-03-05'::date, 2025, '3 Medio A - Cuota 1/10'),
    ('22918982-4', 128532, 2,  '2025-04-05'::date, 2025, '3 Medio A - Cuota 2/10'),
    ('22918982-4', 128532, 3,  '2025-05-05'::date, 2025, '3 Medio A - Cuota 3/10'),
    ('22918982-4', 128532, 4,  '2025-06-05'::date, 2025, '3 Medio A - Cuota 4/10'),
    ('22918982-4', 128532, 5,  '2025-07-05'::date, 2025, '3 Medio A - Cuota 5/10'),
    ('22918982-4', 128532, 6,  '2025-08-05'::date, 2025, '3 Medio A - Cuota 6/10'),
    ('22918982-4', 128532, 7,  '2025-09-05'::date, 2025, '3 Medio A - Cuota 7/10'),
    ('22918982-4', 128532, 8,  '2025-10-05'::date, 2025, '3 Medio A - Cuota 8/10'),
    ('22918982-4', 128532, 9,  '2025-11-05'::date, 2025, '3 Medio A - Cuota 9/10'),
    ('22918982-4', 128532, 10, '2025-12-05'::date, 2025, '3 Medio A - Cuota 10/10'),

    -- =============================================
    -- 3 Medio B — 10 cuotas (only 1 & 10 specified, generating all)
    -- =============================================

    -- 22982378-7
    ('22982378-7', 128532, 1,  '2025-03-05'::date, 2025, '3 Medio B - Cuota 1/10'),
    ('22982378-7', 128532, 2,  '2025-04-05'::date, 2025, '3 Medio B - Cuota 2/10'),
    ('22982378-7', 128532, 3,  '2025-05-05'::date, 2025, '3 Medio B - Cuota 3/10'),
    ('22982378-7', 128532, 4,  '2025-06-05'::date, 2025, '3 Medio B - Cuota 4/10'),
    ('22982378-7', 128532, 5,  '2025-07-05'::date, 2025, '3 Medio B - Cuota 5/10'),
    ('22982378-7', 128532, 6,  '2025-08-05'::date, 2025, '3 Medio B - Cuota 6/10'),
    ('22982378-7', 128532, 7,  '2025-09-05'::date, 2025, '3 Medio B - Cuota 7/10'),
    ('22982378-7', 128532, 8,  '2025-10-05'::date, 2025, '3 Medio B - Cuota 8/10'),
    ('22982378-7', 128532, 9,  '2025-11-05'::date, 2025, '3 Medio B - Cuota 9/10'),
    ('22982378-7', 128532, 10, '2025-12-05'::date, 2025, '3 Medio B - Cuota 10/10'),

    -- 22429820-K
    ('22429820-K', 128532, 1,  '2025-03-05'::date, 2025, '3 Medio B - Cuota 1/10'),
    ('22429820-K', 128532, 2,  '2025-04-05'::date, 2025, '3 Medio B - Cuota 2/10'),
    ('22429820-K', 128532, 3,  '2025-05-05'::date, 2025, '3 Medio B - Cuota 3/10'),
    ('22429820-K', 128532, 4,  '2025-06-05'::date, 2025, '3 Medio B - Cuota 4/10'),
    ('22429820-K', 128532, 5,  '2025-07-05'::date, 2025, '3 Medio B - Cuota 5/10'),
    ('22429820-K', 128532, 6,  '2025-08-05'::date, 2025, '3 Medio B - Cuota 6/10'),
    ('22429820-K', 128532, 7,  '2025-09-05'::date, 2025, '3 Medio B - Cuota 7/10'),
    ('22429820-K', 128532, 8,  '2025-10-05'::date, 2025, '3 Medio B - Cuota 8/10'),
    ('22429820-K', 128532, 9,  '2025-11-05'::date, 2025, '3 Medio B - Cuota 9/10'),
    ('22429820-K', 128532, 10, '2025-12-05'::date, 2025, '3 Medio B - Cuota 10/10'),

    -- 22788468-1
    ('22788468-1', 128532, 1,  '2025-03-05'::date, 2025, '3 Medio B - Cuota 1/10'),
    ('22788468-1', 128532, 2,  '2025-04-05'::date, 2025, '3 Medio B - Cuota 2/10'),
    ('22788468-1', 128532, 3,  '2025-05-05'::date, 2025, '3 Medio B - Cuota 3/10'),
    ('22788468-1', 128532, 4,  '2025-06-05'::date, 2025, '3 Medio B - Cuota 4/10'),
    ('22788468-1', 128532, 5,  '2025-07-05'::date, 2025, '3 Medio B - Cuota 5/10'),
    ('22788468-1', 128532, 6,  '2025-08-05'::date, 2025, '3 Medio B - Cuota 6/10'),
    ('22788468-1', 128532, 7,  '2025-09-05'::date, 2025, '3 Medio B - Cuota 7/10'),
    ('22788468-1', 128532, 8,  '2025-10-05'::date, 2025, '3 Medio B - Cuota 8/10'),
    ('22788468-1', 128532, 9,  '2025-11-05'::date, 2025, '3 Medio B - Cuota 9/10'),
    ('22788468-1', 128532, 10, '2025-12-05'::date, 2025, '3 Medio B - Cuota 10/10'),

    -- 23042156-0
    ('23042156-0', 128532, 1,  '2025-03-05'::date, 2025, '3 Medio B - Cuota 1/10'),
    ('23042156-0', 128532, 2,  '2025-04-05'::date, 2025, '3 Medio B - Cuota 2/10'),
    ('23042156-0', 128532, 3,  '2025-05-05'::date, 2025, '3 Medio B - Cuota 3/10'),
    ('23042156-0', 128532, 4,  '2025-06-05'::date, 2025, '3 Medio B - Cuota 4/10'),
    ('23042156-0', 128532, 5,  '2025-07-05'::date, 2025, '3 Medio B - Cuota 5/10'),
    ('23042156-0', 128532, 6,  '2025-08-05'::date, 2025, '3 Medio B - Cuota 6/10'),
    ('23042156-0', 128532, 7,  '2025-09-05'::date, 2025, '3 Medio B - Cuota 7/10'),
    ('23042156-0', 128532, 8,  '2025-10-05'::date, 2025, '3 Medio B - Cuota 8/10'),
    ('23042156-0', 128532, 9,  '2025-11-05'::date, 2025, '3 Medio B - Cuota 9/10'),
    ('23042156-0', 128532, 10, '2025-12-05'::date, 2025, '3 Medio B - Cuota 10/10'),

    -- 22828650-8
    ('22828650-8', 128532, 1,  '2025-03-05'::date, 2025, '3 Medio B - Cuota 1/10'),
    ('22828650-8', 128532, 2,  '2025-04-05'::date, 2025, '3 Medio B - Cuota 2/10'),
    ('22828650-8', 128532, 3,  '2025-05-05'::date, 2025, '3 Medio B - Cuota 3/10'),
    ('22828650-8', 128532, 4,  '2025-06-05'::date, 2025, '3 Medio B - Cuota 4/10'),
    ('22828650-8', 128532, 5,  '2025-07-05'::date, 2025, '3 Medio B - Cuota 5/10'),
    ('22828650-8', 128532, 6,  '2025-08-05'::date, 2025, '3 Medio B - Cuota 6/10'),
    ('22828650-8', 128532, 7,  '2025-09-05'::date, 2025, '3 Medio B - Cuota 7/10'),
    ('22828650-8', 128532, 8,  '2025-10-05'::date, 2025, '3 Medio B - Cuota 8/10'),
    ('22828650-8', 128532, 9,  '2025-11-05'::date, 2025, '3 Medio B - Cuota 9/10'),
    ('22828650-8', 128532, 10, '2025-12-05'::date, 2025, '3 Medio B - Cuota 10/10'),

    -- 22692513-9
    ('22692513-9', 128532, 1,  '2025-03-05'::date, 2025, '3 Medio B - Cuota 1/10'),
    ('22692513-9', 128532, 2,  '2025-04-05'::date, 2025, '3 Medio B - Cuota 2/10'),
    ('22692513-9', 128532, 3,  '2025-05-05'::date, 2025, '3 Medio B - Cuota 3/10'),
    ('22692513-9', 128532, 4,  '2025-06-05'::date, 2025, '3 Medio B - Cuota 4/10'),
    ('22692513-9', 128532, 5,  '2025-07-05'::date, 2025, '3 Medio B - Cuota 5/10'),
    ('22692513-9', 128532, 6,  '2025-08-05'::date, 2025, '3 Medio B - Cuota 6/10'),
    ('22692513-9', 128532, 7,  '2025-09-05'::date, 2025, '3 Medio B - Cuota 7/10'),
    ('22692513-9', 128532, 8,  '2025-10-05'::date, 2025, '3 Medio B - Cuota 8/10'),
    ('22692513-9', 128532, 9,  '2025-11-05'::date, 2025, '3 Medio B - Cuota 9/10'),
    ('22692513-9', 128532, 10, '2025-12-05'::date, 2025, '3 Medio B - Cuota 10/10'),

    -- =============================================
    -- 3 Medio B — CUOTA UNICA (CONTADO)
    -- =============================================

    -- 22767771-6 — Pago al contado, monto total del arancel anual
    ('22767771-6', 1285320, 1, '2025-03-05'::date, 2025, '3 Medio B - CUOTA UNICA (CONTADO)'),

    -- =============================================
    -- 4 Medio A — 10 cuotas (only 1 & 10 specified, generating all)
    -- =============================================

    -- 22597780-1 (JOSE OLLINO BRAVO)
    ('22597780-1', 128532, 1,  '2025-03-05'::date, 2025, '4 Medio A - Cuota 1/10'),
    ('22597780-1', 128532, 2,  '2025-04-05'::date, 2025, '4 Medio A - Cuota 2/10'),
    ('22597780-1', 128532, 3,  '2025-05-05'::date, 2025, '4 Medio A - Cuota 3/10'),
    ('22597780-1', 128532, 4,  '2025-06-05'::date, 2025, '4 Medio A - Cuota 4/10'),
    ('22597780-1', 128532, 5,  '2025-07-05'::date, 2025, '4 Medio A - Cuota 5/10'),
    ('22597780-1', 128532, 6,  '2025-08-05'::date, 2025, '4 Medio A - Cuota 6/10'),
    ('22597780-1', 128532, 7,  '2025-09-05'::date, 2025, '4 Medio A - Cuota 7/10'),
    ('22597780-1', 128532, 8,  '2025-10-05'::date, 2025, '4 Medio A - Cuota 8/10'),
    ('22597780-1', 128532, 9,  '2025-11-05'::date, 2025, '4 Medio A - Cuota 9/10'),
    ('22597780-1', 128532, 10, '2025-12-05'::date, 2025, '4 Medio A - Cuota 10/10'),

    -- 22656288-5 (LUCIA AMPARO AROS BRIONES)
    ('22656288-5', 128532, 1,  '2025-03-05'::date, 2025, '4 Medio A - Cuota 1/10'),
    ('22656288-5', 128532, 2,  '2025-04-05'::date, 2025, '4 Medio A - Cuota 2/10'),
    ('22656288-5', 128532, 3,  '2025-05-05'::date, 2025, '4 Medio A - Cuota 3/10'),
    ('22656288-5', 128532, 4,  '2025-06-05'::date, 2025, '4 Medio A - Cuota 4/10'),
    ('22656288-5', 128532, 5,  '2025-07-05'::date, 2025, '4 Medio A - Cuota 5/10'),
    ('22656288-5', 128532, 6,  '2025-08-05'::date, 2025, '4 Medio A - Cuota 6/10'),
    ('22656288-5', 128532, 7,  '2025-09-05'::date, 2025, '4 Medio A - Cuota 7/10'),
    ('22656288-5', 128532, 8,  '2025-10-05'::date, 2025, '4 Medio A - Cuota 8/10'),
    ('22656288-5', 128532, 9,  '2025-11-05'::date, 2025, '4 Medio A - Cuota 9/10'),
    ('22656288-5', 128532, 10, '2025-12-05'::date, 2025, '4 Medio A - Cuota 10/10')
),

-- Step 2: Resolve student UUIDs and guardian from DB
resolved AS (
  SELECT
    s.id        AS student_id,
    sg.guardian_id,
    s.owner_id,
    fs.amount,
    fs.numero_cuota,
    fs.due_date,
    fs.year_academico,
    fs.notes,
    fs.run_clean
  FROM fee_source fs
  JOIN public.students s
    ON replace(s.run, '.', '') = fs.run_clean
  -- Un solo apoderado por alumno: dos filas con la misma cuota rompen el ON CONFLICT DO UPDATE.
  LEFT JOIN LATERAL (
    SELECT sg.guardian_id
      FROM public.student_guardian sg
     WHERE sg.student_id = s.id
       AND sg.is_primary = true
     ORDER BY sg.created_at, sg.id
     LIMIT 1
  ) sg ON true
)

-- Step 3: UPSERT — insert new fees, update existing ones
-- Preserves: payment_method, num_boleta, mov_bancario, enrollment_id, meta, institucion_financiera, fee_curso
-- Updates:   amount, status (→ paid), payment_date (→ due_date), due_date, notes, year
INSERT INTO public.fee (
  student_id,
  guardian_id,
  amount,
  due_date,
  payment_date,
  status,
  owner_id,
  year_academico,
  numero_cuota,
  notes,
  year
)
SELECT
  r.student_id,
  r.guardian_id,
  r.amount,
  r.due_date,
  r.due_date,       -- payment_date = due_date (punto 5)
  'paid',
  r.owner_id,
  r.year_academico,
  r.numero_cuota,
  r.notes,
  r.year_academico
FROM resolved r
WHERE r.student_id IS NOT NULL
ON CONFLICT (student_id, year_academico, numero_cuota)
  WHERE student_id IS NOT NULL AND year_academico IS NOT NULL AND numero_cuota IS NOT NULL
DO UPDATE SET
  amount       = EXCLUDED.amount,
  due_date     = EXCLUDED.due_date,
  payment_date = EXCLUDED.payment_date,
  status       = EXCLUDED.status,
  notes        = EXCLUDED.notes,
  year_academico = EXCLUDED.year_academico,
  year         = EXCLUDED.year,
  updated_at   = now();

-- =============================================================================
-- VERIFICATION: check how many fees were affected
-- =============================================================================
-- Run this after the INSERT to verify:

-- SELECT
--   replace(s.run, '.', '') AS run,
--   s.whole_name,
--   f.numero_cuota,
--   f.amount,
--   f.due_date,
--   f.payment_date,
--   f.status,
--   f.notes
-- FROM public.fee f
-- JOIN public.students s ON s.id = f.student_id
-- WHERE f.year_academico = 2025
--   AND replace(s.run, '.', '') IN (
--     '23286265-3','23205714-9','23252188-0','23111722-9','23200888-1',
--     '23251961-4','23160195-3',
--     '22994477-0','22918982-4',
--     '22982378-7','22429820-K','22788468-1','23042156-0','22828650-8','22692513-9',
--     '22767771-6',
--     '22597780-1','22656288-5'
--   )
-- ORDER BY s.run, f.numero_cuota;

COMMIT;
