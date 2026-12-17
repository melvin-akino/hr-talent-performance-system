-- 038_feature_guard_and_password_lifecycle.sql
-- Adds narrow SECURITY DEFINER helpers for FeatureGuard org resolution and
-- self-service native password change / must_change_password lifecycle.

BEGIN;

CREATE OR REPLACE FUNCTION app.lookup_employee_org(p_employee_id UUID) RETURNS UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app AS $$
  SELECT org_id
    FROM public.employee
   WHERE id = p_employee_id
     AND deleted_at IS NULL
     AND status <> 'separated'
   LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION app.get_user_password_state(p_employee_id UUID)
RETURNS TABLE (
  employee_id          UUID,
  password_hash        TEXT,
  must_change_password BOOLEAN,
  is_verified          BOOLEAN
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app AS $$
  SELECT uc.employee_id, uc.password_hash, uc.must_change_password, uc.is_verified
    FROM app.user_credential uc
    JOIN public.employee e ON e.id = uc.employee_id
   WHERE uc.employee_id = p_employee_id
     AND e.deleted_at IS NULL
     AND e.status <> 'separated'
   LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION app.update_own_password(
  p_employee_id UUID,
  p_new_hash    TEXT
) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app AS $$
BEGIN
  IF p_new_hash IS NULL OR length(trim(p_new_hash)) = 0 THEN
    RETURN FALSE;
  END IF;

  UPDATE app.user_credential uc
     SET password_hash = p_new_hash,
         must_change_password = FALSE,
         updated_at = now()
    FROM public.employee e
   WHERE uc.employee_id = p_employee_id
     AND e.id = uc.employee_id
     AND e.deleted_at IS NULL
     AND e.status <> 'separated';

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION app.lookup_employee_org(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.get_user_password_state(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.update_own_password(UUID, TEXT) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION app.lookup_employee_org(UUID) TO hr_app;
GRANT EXECUTE ON FUNCTION app.get_user_password_state(UUID) TO hr_app;
GRANT EXECUTE ON FUNCTION app.update_own_password(UUID, TEXT) TO hr_app;

-- Allow employees to upsert their own 201 document acknowledgements (ON CONFLICT DO UPDATE)
DROP POLICY IF EXISTS doc_ack_update ON employee_document_acknowledgement;
CREATE POLICY doc_ack_update ON employee_document_acknowledgement FOR UPDATE
  USING (
    (org_id = app.current_org_id() AND employee_id = app.current_employee_id())
    OR app.is_platform_superadmin()
  )
  WITH CHECK (
    (org_id = app.current_org_id() AND employee_id = app.current_employee_id())
    OR app.is_platform_superadmin()
  );
GRANT UPDATE ON employee_document_acknowledgement TO hr_app;

COMMIT;
