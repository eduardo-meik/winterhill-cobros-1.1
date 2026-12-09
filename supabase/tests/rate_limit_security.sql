-- Run only in a disposable PostgreSQL instance; this creates roles and tables.
\set ON_ERROR_STOP on

CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;

\ir ../migrations/20251108000001_rate_limit.sql
GRANT EXECUTE ON FUNCTION public.check_and_increment_rate_limit(text, integer, integer, timestamptz)
  TO anon, authenticated;
\ir ../migrations/20261209110000_fix_rate_limit_result.sql

SET ROLE service_role;
DO $$
DECLARE
  result record;
BEGIN
  SELECT * INTO STRICT result FROM public.check_and_increment_rate_limit('test', 2, 60, '2026-01-01 00:00:00+00');
  IF NOT result.allowed OR result.remaining <> 1 OR result.current_count <> 1 THEN
    RAISE EXCEPTION 'first request should be allowed';
  END IF;
  SELECT * INTO STRICT result FROM public.check_and_increment_rate_limit('test', 2, 60, '2026-01-01 00:00:01+00');
  IF NOT result.allowed OR result.remaining <> 0 OR result.current_count <> 2 THEN
    RAISE EXCEPTION 'second request should be allowed';
  END IF;
  SELECT * INTO STRICT result FROM public.check_and_increment_rate_limit('test', 2, 60, '2026-01-01 00:00:02+00');
  IF result.allowed OR result.remaining <> 0 OR result.current_count <> 3 THEN
    RAISE EXCEPTION 'third request should be blocked';
  END IF;
  SELECT * INTO STRICT result FROM public.check_and_increment_rate_limit('test', 2, 60, '2026-01-01 00:01:00+00');
  IF NOT result.allowed OR result.current_count <> 1 THEN
    RAISE EXCEPTION 'new window should start a new counter';
  END IF;
  BEGIN
    PERFORM public.check_and_increment_rate_limit('test', 2, 0);
    RAISE EXCEPTION 'invalid window accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END;
$$;
RESET ROLE;

SET ROLE anon;
DO $$ BEGIN
  BEGIN
    PERFORM public.check_and_increment_rate_limit('test', 2, 60);
    RAISE EXCEPTION 'anonymous user can access service rate limiter';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

SET ROLE authenticated;
DO $$ BEGIN
  BEGIN
    PERFORM public.check_and_increment_rate_limit('test', 2, 60);
    RAISE EXCEPTION 'authenticated user can access service rate limiter';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
