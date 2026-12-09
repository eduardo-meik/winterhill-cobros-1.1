BEGIN;

CREATE OR REPLACE FUNCTION public.check_and_increment_rate_limit(
  p_key text,
  p_limit integer,
  p_window_seconds integer,
  p_now timestamptz DEFAULT now()
) RETURNS TABLE (
  allowed boolean,
  remaining integer,
  reset_at timestamptz,
  current_count integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_window_start timestamptz;
  v_count integer;
BEGIN
  IF p_key IS NULL OR p_key = '' OR p_limit IS NULL OR p_limit <= 0
     OR p_window_seconds IS NULL OR p_window_seconds <= 0 OR p_now IS NULL THEN
    RAISE EXCEPTION 'Invalid rate limit parameters' USING ERRCODE = '22023';
  END IF;

  v_window_start := to_timestamp(floor(extract(epoch FROM p_now) / p_window_seconds) * p_window_seconds);
  INSERT INTO public.rate_limit_counters(key, window_start, count)
  VALUES (p_key, v_window_start, 1)
  ON CONFLICT (key, window_start)
  DO UPDATE SET count = public.rate_limit_counters.count + 1
  RETURNING count INTO v_count;

  allowed := v_count <= p_limit;
  remaining := greatest(p_limit - v_count, 0);
  reset_at := v_window_start + make_interval(secs => p_window_seconds);
  current_count := v_count;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.check_and_increment_rate_limit(text, integer, integer, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_increment_rate_limit(text, integer, integer, timestamptz)
  TO service_role;

DO $$
BEGIN
  IF has_function_privilege('anon', 'public.check_and_increment_rate_limit(text,integer,integer,timestamptz)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.check_and_increment_rate_limit(text,integer,integer,timestamptz)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.check_and_increment_rate_limit(text,integer,integer,timestamptz)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Rate limit function has unexpected effective execute privileges';
  END IF;
END;
$$;

COMMIT;
