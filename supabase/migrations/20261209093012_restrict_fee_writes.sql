DROP POLICY IF EXISTS fee_staff_insert_only ON public.fee;
CREATE POLICY fee_staff_insert_only ON public.fee
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (public.get_current_user_role() IN ('admin', 'asist'));

DROP POLICY IF EXISTS fee_staff_update_only ON public.fee;
CREATE POLICY fee_staff_update_only ON public.fee
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (public.get_current_user_role() IN ('admin', 'asist'))
  WITH CHECK (public.get_current_user_role() IN ('admin', 'asist'));

DROP POLICY IF EXISTS fee_staff_delete_only ON public.fee;
CREATE POLICY fee_staff_delete_only ON public.fee
  AS RESTRICTIVE FOR DELETE TO authenticated
  USING (public.get_current_user_role() IN ('admin', 'asist'));
