-- 039_credential_provisioning_and_reset.sql
-- Adds one-time password reset/invite tokens and SECURITY DEFINER functions for
-- HR credential provisioning (single/bulk) and password reset lifecycle.

BEGIN;

CREATE TABLE IF NOT EXISTS app.password_reset_token (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.employee(id) ON DELETE CASCADE,
  org_id      UUID NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  purpose     VARCHAR(32) NOT NULL DEFAULT 'reset' CHECK (purpose IN ('invite', 'reset')),
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_by  UUID REFERENCES public.employee(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_password_reset_token_emp_active
  ON app.password_reset_token (employee_id)
  WHERE used_at IS NULL;

ALTER TABLE app.password_reset_token ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.password_reset_token FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS password_reset_token_superadmin_only ON app.password_reset_token;
CREATE POLICY password_reset_token_superadmin_only ON app.password_reset_token FOR ALL
  USING (app.is_platform_superadmin())
  WITH CHECK (app.is_platform_superadmin());

REVOKE ALL ON app.password_reset_token FROM PUBLIC, hr_app;

-- Provision or reset a tenant employee's login credential + ensure baseline 'employee' role
CREATE OR REPLACE FUNCTION app.provision_employee_credential(
  p_org_id        UUID,
  p_employee_id   UUID,
  p_email         CITEXT,
  p_password_hash TEXT,
  p_must_change   BOOLEAN DEFAULT TRUE
)
RETURNS TABLE (
  employee_id UUID,
  email       TEXT,
  created     BOOLEAN
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app AS $$
DECLARE
  v_clean_email TEXT := lower(trim(p_email::TEXT));
  v_exists      BOOLEAN;
  v_emp_role_id UUID;
BEGIN
  IF v_clean_email IS NULL OR v_clean_email = '' THEN
    RAISE EXCEPTION 'Login email is required to provision credentials';
  END IF;

  PERFORM 1
     FROM public.employee e
     JOIN public.organization o ON o.id = e.org_id
    WHERE e.id = p_employee_id
      AND e.org_id = p_org_id
      AND e.deleted_at IS NULL
      AND e.status <> 'separated'
      AND o.status IN ('active', 'trial');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active employee not found in organization';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM app.user_credential uc WHERE uc.employee_id = p_employee_id
  ) INTO v_exists;

  INSERT INTO app.user_credential (
    employee_id, org_id, email, password_hash, is_verified, must_change_password, updated_at
  ) VALUES (
    p_employee_id, p_org_id, v_clean_email::CITEXT, p_password_hash, TRUE, COALESCE(p_must_change, TRUE), now()
  )
  ON CONFLICT ON CONSTRAINT user_credential_pkey DO UPDATE
     SET email = EXCLUDED.email,
         password_hash = EXCLUDED.password_hash,
         is_verified = TRUE,
         must_change_password = EXCLUDED.must_change_password,
         updated_at = now();

  -- Ensure baseline 'employee' role exists if employee has no active role assignment
  IF NOT EXISTS (
    SELECT 1
      FROM public.role_assignment ra
     WHERE ra.org_id = p_org_id
       AND ra.employee_id = p_employee_id
       AND ra.effective_from <= CURRENT_DATE
       AND (ra.effective_to IS NULL OR CURRENT_DATE < ra.effective_to)
  ) THEN
    SELECT id INTO v_emp_role_id
      FROM public.app_role
     WHERE org_id = p_org_id AND code = 'employee'
     LIMIT 1;
    IF v_emp_role_id IS NOT NULL THEN
      INSERT INTO public.role_assignment (org_id, employee_id, role_id, effective_from)
      VALUES (p_org_id, p_employee_id, v_emp_role_id, CURRENT_DATE)
      ON CONFLICT DO NOTHING;
    END IF;
  END IF;

  RETURN QUERY SELECT p_employee_id, v_clean_email, (NOT v_exists);
END;
$$;

-- Org-scoped credential status list (never exposes password_hash)
CREATE OR REPLACE FUNCTION app.list_credential_statuses_for_org(p_org_id UUID)
RETURNS TABLE (
  employee_id          UUID,
  has_credential       BOOLEAN,
  email                TEXT,
  is_verified          BOOLEAN,
  must_change_password BOOLEAN,
  last_login_at        TIMESTAMPTZ
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app AS $$
  SELECT e.id AS employee_id,
         (uc.employee_id IS NOT NULL) AS has_credential,
         uc.email::TEXT,
         COALESCE(uc.is_verified, FALSE) AS is_verified,
         COALESCE(uc.must_change_password, FALSE) AS must_change_password,
         uc.last_login_at
    FROM public.employee e
    LEFT JOIN app.user_credential uc ON uc.employee_id = e.id
   WHERE e.org_id = p_org_id
     AND e.deleted_at IS NULL
   ORDER BY e.last_name ASC, e.first_name ASC;
$$;

-- Mint single-use SHA-256 hashed invite/reset token (invalidating prior active tokens)
CREATE OR REPLACE FUNCTION app.create_password_reset_token(
  p_org_id      UUID,
  p_employee_id UUID,
  p_token_hash  TEXT,
  p_purpose     TEXT DEFAULT 'reset',
  p_ttl_minutes INTEGER DEFAULT 60,
  p_created_by  UUID DEFAULT NULL
)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app AS $$
DECLARE
  v_expires TIMESTAMPTZ := now() + make_interval(mins => GREATEST(1, COALESCE(p_ttl_minutes, 60)));
BEGIN
  UPDATE app.password_reset_token
     SET used_at = now()
   WHERE employee_id = p_employee_id
     AND used_at IS NULL;

  INSERT INTO app.password_reset_token (
    employee_id, org_id, token_hash, purpose, expires_at, created_by
  ) VALUES (
    p_employee_id, p_org_id, p_token_hash, p_purpose, v_expires, p_created_by
  );

  RETURN v_expires;
END;
$$;

-- Resolve active employee by credential email or work_email for forgot-password email delivery
CREATE OR REPLACE FUNCTION app.lookup_employee_for_reset_request(p_email CITEXT)
RETURNS TABLE (
  employee_id UUID,
  org_id      UUID,
  email       TEXT,
  first_name  TEXT,
  org_name    TEXT
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app AS $$
  SELECT e.id AS employee_id,
         e.org_id,
         COALESCE(uc.email::TEXT, lower(trim(e.work_email::TEXT))) AS email,
         e.first_name::TEXT,
         o.name::TEXT AS org_name
    FROM public.employee e
    JOIN public.organization o ON o.id = e.org_id
    LEFT JOIN app.user_credential uc ON uc.employee_id = e.id
   WHERE (uc.email = p_email OR lower(trim(e.work_email::TEXT)) = lower(trim(p_email::TEXT)))
     AND e.deleted_at IS NULL
     AND e.status <> 'separated'
     AND o.status IN ('active', 'trial')
   ORDER BY (uc.employee_id IS NOT NULL) DESC
   LIMIT 1;
$$;

-- Atomically consume one-time reset/invite token and set user's personal password
CREATE OR REPLACE FUNCTION app.consume_password_reset_token(
  p_token_hash        TEXT,
  p_new_password_hash TEXT
)
RETURNS TABLE (
  employee_id UUID,
  org_id      UUID,
  email       TEXT
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app AS $$
DECLARE
  v_tok         app.password_reset_token%ROWTYPE;
  v_email       TEXT;
  v_emp_role_id UUID;
BEGIN
  IF p_token_hash IS NULL OR length(trim(p_token_hash)) = 0
     OR p_new_password_hash IS NULL OR length(trim(p_new_password_hash)) = 0 THEN
    RETURN;
  END IF;

  SELECT t.* INTO v_tok
    FROM app.password_reset_token t
   WHERE t.token_hash = p_token_hash
     AND t.used_at IS NULL
     AND t.expires_at > now()
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT COALESCE(uc.email::TEXT, lower(trim(e.work_email::TEXT)))
    INTO v_email
    FROM public.employee e
    JOIN public.organization o ON o.id = e.org_id
    LEFT JOIN app.user_credential uc ON uc.employee_id = e.id
   WHERE e.id = v_tok.employee_id
     AND e.org_id = v_tok.org_id
     AND e.deleted_at IS NULL
     AND e.status <> 'separated'
     AND o.status IN ('active', 'trial');

  IF NOT FOUND OR v_email IS NULL OR v_email = '' THEN
    RETURN;
  END IF;

  UPDATE app.password_reset_token
     SET used_at = now()
   WHERE id = v_tok.id;

  INSERT INTO app.user_credential (
    employee_id, org_id, email, password_hash, is_verified, must_change_password, updated_at
  ) VALUES (
    v_tok.employee_id, v_tok.org_id, v_email::CITEXT, p_new_password_hash, TRUE, FALSE, now()
  )
  ON CONFLICT ON CONSTRAINT user_credential_pkey DO UPDATE
     SET password_hash = EXCLUDED.password_hash,
         is_verified = TRUE,
         must_change_password = FALSE,
         updated_at = now();

  IF NOT EXISTS (
    SELECT 1
      FROM public.role_assignment ra
     WHERE ra.org_id = v_tok.org_id
       AND ra.employee_id = v_tok.employee_id
       AND ra.effective_from <= CURRENT_DATE
       AND (ra.effective_to IS NULL OR CURRENT_DATE < ra.effective_to)
  ) THEN
    SELECT id INTO v_emp_role_id
      FROM public.app_role
     WHERE org_id = v_tok.org_id AND code = 'employee'
     LIMIT 1;
    IF v_emp_role_id IS NOT NULL THEN
      INSERT INTO public.role_assignment (org_id, employee_id, role_id, effective_from)
      VALUES (v_tok.org_id, v_tok.employee_id, v_emp_role_id, CURRENT_DATE)
      ON CONFLICT DO NOTHING;
    END IF;
  END IF;

  RETURN QUERY SELECT v_tok.employee_id, v_tok.org_id, v_email;
END;
$$;

REVOKE ALL ON FUNCTION app.provision_employee_credential(UUID, UUID, CITEXT, TEXT, BOOLEAN) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.list_credential_statuses_for_org(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.create_password_reset_token(UUID, UUID, TEXT, TEXT, INTEGER, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.lookup_employee_for_reset_request(CITEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.consume_password_reset_token(TEXT, TEXT) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION app.provision_employee_credential(UUID, UUID, CITEXT, TEXT, BOOLEAN) TO hr_app;
GRANT EXECUTE ON FUNCTION app.list_credential_statuses_for_org(UUID) TO hr_app;
GRANT EXECUTE ON FUNCTION app.create_password_reset_token(UUID, UUID, TEXT, TEXT, INTEGER, UUID) TO hr_app;
GRANT EXECUTE ON FUNCTION app.lookup_employee_for_reset_request(CITEXT) TO hr_app;
GRANT EXECUTE ON FUNCTION app.consume_password_reset_token(TEXT, TEXT) TO hr_app;

COMMIT;
