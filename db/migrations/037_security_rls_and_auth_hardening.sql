-- 037_security_rls_and_auth_hardening.sql
-- Hardens RLS across Phase 2-5 tables, secures superadmin & auth lookup functions,
-- closes broken authorization/self-approval gaps, and adds idempotency/ack tables.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Role & Reporting-Line Security Helper Functions (SECURITY DEFINER)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.has_any_role(p_codes TEXT[]) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public AS $$
  SELECT EXISTS (
    SELECT 1
      FROM role_assignment ra
      JOIN app_role r ON r.id = ra.role_id
     WHERE ra.employee_id = app.current_employee_id()
       AND ra.org_id = app.current_org_id()
       AND r.code = ANY(p_codes)
       AND ra.effective_from <= CURRENT_DATE
       AND (ra.effective_to IS NULL OR CURRENT_DATE < ra.effective_to)
  );
$$;

CREATE OR REPLACE FUNCTION app.is_hr_or_admin() RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public AS $$
  SELECT app.is_security_admin()
      OR app.has_any_role(ARRAY['hr_admin', 'hr_partner']);
$$;

CREATE OR REPLACE FUNCTION app.is_manager_of(p_employee_id UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public AS $$
  SELECT app.is_hr_or_admin()
      OR EXISTS (
        SELECT 1
          FROM reporting_line rl
         WHERE rl.org_id = app.current_org_id()
           AND rl.employee_id = p_employee_id
           AND rl.supervisor_employee_id = app.current_employee_id()
           AND rl.effective_from <= CURRENT_DATE
           AND (rl.effective_to IS NULL OR CURRENT_DATE < rl.effective_to)
      );
$$;

CREATE OR REPLACE FUNCTION app.deduct_leave_balance(
  p_org_id UUID,
  p_employee_id UUID,
  p_leave_type_id UUID,
  p_year INTEGER,
  p_days NUMERIC
) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public AS $$
DECLARE
  v_alloc_id UUID;
  v_remaining NUMERIC;
BEGIN
  IF p_days IS NULL OR p_days <= 0 THEN
    RETURN FALSE;
  END IF;

  SELECT id, remaining_days
    INTO v_alloc_id, v_remaining
    FROM leave_allocation
   WHERE org_id = p_org_id
     AND employee_id = p_employee_id
     AND leave_type_id = p_leave_type_id
     AND year = p_year
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  IF v_remaining < p_days THEN
    RETURN FALSE;
  END IF;

  UPDATE leave_allocation
     SET used_days = used_days + p_days,
         updated_at = now()
   WHERE id = v_alloc_id;

  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION app.touch_terminal_punch(p_employee_id UUID) RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = app, public AS $$
  UPDATE app.terminal_credential
     SET last_punch_at = now(),
         updated_at = now()
   WHERE employee_id = p_employee_id;
$$;

-- ---------------------------------------------------------------------------
-- 2. Auth, Superadmin & Kiosk Lookup Hardening (H-1, H-3, H-4)
-- ---------------------------------------------------------------------------

-- Require active employee (not separated), verified credential, active/trial org
CREATE OR REPLACE FUNCTION app.lookup_user_for_auth(p_email CITEXT)
RETURNS TABLE (
  employee_id   UUID,
  org_id        UUID,
  password_hash TEXT,
  is_verified   BOOLEAN,
  first_name    TEXT,
  last_name     TEXT,
  employee_no   TEXT,
  work_email    TEXT,
  org_name      TEXT,
  org_code      TEXT,
  org_slug      TEXT,
  org_status    TEXT,
  org_plan_tier TEXT
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public AS $$
  SELECT uc.employee_id, uc.org_id, uc.password_hash, uc.is_verified,
         e.first_name, e.last_name, e.employee_no, e.work_email,
         o.name AS org_name, o.code AS org_code, o.slug AS org_slug,
         o.status AS org_status, o.plan_tier AS org_plan_tier
    FROM app.user_credential uc
    JOIN employee e ON e.id = uc.employee_id
    JOIN organization o ON o.id = uc.org_id
   WHERE uc.email = p_email
     AND e.deleted_at IS NULL
     AND e.status <> 'separated'
     AND uc.is_verified = TRUE
     AND o.status IN ('active', 'trial');
$$;

-- Narrow superadmin login lookup so app.platform_superadmin can be locked by RLS
CREATE OR REPLACE FUNCTION app.lookup_superadmin_for_auth(p_email CITEXT)
RETURNS TABLE (
  id            UUID,
  email         TEXT,
  password_hash TEXT,
  full_name     TEXT,
  is_active     BOOLEAN
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public AS $$
  SELECT sa.id, sa.email::TEXT, sa.password_hash, sa.full_name, sa.is_active
    FROM app.platform_superadmin sa
   WHERE sa.email = p_email
   LIMIT 1;
$$;

-- Tenant-scoped kiosk credential lookup (prevents cross-tenant EMP-0001 collisions)
CREATE OR REPLACE FUNCTION app.lookup_kiosk_credential_for_org(
  p_org_id UUID,
  p_employee_no TEXT
)
RETURNS TABLE (
  employee_id    UUID,
  org_id         UUID,
  employee_no    TEXT,
  first_name     TEXT,
  last_name      TEXT,
  kiosk_pin_hash TEXT,
  is_active      BOOLEAN
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public AS $$
  SELECT e.id AS employee_id,
         e.org_id,
         e.employee_no::TEXT,
         e.first_name::TEXT,
         e.last_name::TEXT,
         tc.kiosk_pin_hash,
         tc.is_active
    FROM employee e
    JOIN organization o ON o.id = e.org_id
    JOIN app.terminal_credential tc ON tc.employee_id = e.id
   WHERE e.org_id = p_org_id
     AND UPPER(e.employee_no) = UPPER(p_employee_no)
     AND e.deleted_at IS NULL
     AND e.status <> 'separated'
     AND o.status IN ('active', 'trial')
     AND app.is_feature_enabled(e.org_id, 'feature_time_attendance')
   LIMIT 1;
$$;

-- Harden legacy lookup_kiosk_credential to also block separated employees & closed orgs
CREATE OR REPLACE FUNCTION app.lookup_kiosk_credential(p_employee_no TEXT)
RETURNS TABLE (
  employee_id    UUID,
  org_id         UUID,
  employee_no    TEXT,
  first_name     TEXT,
  last_name      TEXT,
  kiosk_pin_hash TEXT,
  is_active      BOOLEAN
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = app, public AS $$
  SELECT e.id AS employee_id,
         e.org_id,
         e.employee_no::TEXT,
         e.first_name::TEXT,
         e.last_name::TEXT,
         tc.kiosk_pin_hash,
         tc.is_active
    FROM employee e
    JOIN organization o ON o.id = e.org_id
    JOIN app.terminal_credential tc ON tc.employee_id = e.id
   WHERE UPPER(e.employee_no) = UPPER(p_employee_no)
     AND e.deleted_at IS NULL
     AND e.status <> 'separated'
     AND o.status IN ('active', 'trial')
     AND app.is_feature_enabled(e.org_id, 'feature_time_attendance')
   LIMIT 1;
$$;

-- Trigger: Automatically revoke terminal & login credentials when employee separates
CREATE OR REPLACE FUNCTION app.revoke_separated_employee_credentials() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, public AS $$
BEGIN
  IF NEW.status = 'separated' AND (OLD.status IS DISTINCT FROM 'separated') THEN
    UPDATE app.user_credential
       SET is_verified = FALSE,
           updated_at = now()
     WHERE employee_id = NEW.id;

    UPDATE app.terminal_credential
       SET is_active = FALSE,
           updated_at = now()
     WHERE employee_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_employee_revoke_creds_on_separation ON employee;
CREATE TRIGGER trg_employee_revoke_creds_on_separation
  AFTER UPDATE OF status ON employee
  FOR EACH ROW
  EXECUTE FUNCTION app.revoke_separated_employee_credentials();

GRANT EXECUTE ON FUNCTION app.has_any_role(TEXT[]) TO hr_app, hr_migrator;
GRANT EXECUTE ON FUNCTION app.is_hr_or_admin() TO hr_app, hr_migrator;
GRANT EXECUTE ON FUNCTION app.is_manager_of(UUID) TO hr_app, hr_migrator;
GRANT EXECUTE ON FUNCTION app.deduct_leave_balance(UUID, UUID, UUID, INTEGER, NUMERIC) TO hr_app, hr_migrator;
GRANT EXECUTE ON FUNCTION app.touch_terminal_punch(UUID) TO hr_app, hr_migrator;
GRANT EXECUTE ON FUNCTION app.lookup_superadmin_for_auth(CITEXT) TO hr_app, hr_migrator;
GRANT EXECUTE ON FUNCTION app.lookup_kiosk_credential_for_org(UUID, TEXT) TO hr_app, hr_migrator;

-- ---------------------------------------------------------------------------
-- 3. Schema Additions (Idempotent Loan Amortization & Per-User Policy Acks)
-- ---------------------------------------------------------------------------

-- Deduplicate any hypothetical duplicate loan payment rows before adding unique index
DELETE FROM loan_amortization_payment a
USING loan_amortization_payment b
WHERE a.ctid < b.ctid
  AND a.loan_id = b.loan_id
  AND a.payroll_run_id = b.payroll_run_id;

CREATE UNIQUE INDEX IF NOT EXISTS uq_loan_amort_loan_run
  ON loan_amortization_payment (loan_id, payroll_run_id);

CREATE TABLE IF NOT EXISTS employee_document_acknowledgement (
  document_id     UUID NOT NULL REFERENCES employee_document(id) ON DELETE CASCADE,
  employee_id     UUID NOT NULL REFERENCES employee(id) ON DELETE CASCADE,
  org_id          UUID NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  acknowledged_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (document_id, employee_id)
);

-- Backfill any existing shared policy acknowledgements before switching reads
INSERT INTO employee_document_acknowledgement (document_id, employee_id, org_id, acknowledged_at)
SELECT ed.id, ed.acknowledged_by, ed.org_id, COALESCE(ed.acknowledged_at, now())
  FROM employee_document ed
 WHERE ed.acknowledged_by IS NOT NULL
ON CONFLICT DO NOTHING;

ALTER TABLE employee_document_acknowledgement ENABLE ROW LEVEL SECURITY;
ALTER TABLE employee_document_acknowledgement FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS doc_ack_read ON employee_document_acknowledgement;
CREATE POLICY doc_ack_read ON employee_document_acknowledgement FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_hr_or_admin()))
    OR app.is_platform_superadmin()
  );

DROP POLICY IF EXISTS doc_ack_insert ON employee_document_acknowledgement;
CREATE POLICY doc_ack_insert ON employee_document_acknowledgement FOR INSERT
  WITH CHECK (
    (org_id = app.current_org_id() AND employee_id = app.current_employee_id())
    OR app.is_platform_superadmin()
  );

GRANT SELECT, INSERT ON employee_document_acknowledgement TO hr_app;

-- ---------------------------------------------------------------------------
-- 4. Lock Down Superadmin & App Schema Tables (H-4)
-- ---------------------------------------------------------------------------

ALTER TABLE app.platform_superadmin ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.platform_superadmin FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_superadmin_only ON app.platform_superadmin;
CREATE POLICY platform_superadmin_only ON app.platform_superadmin FOR ALL
  USING (app.is_platform_superadmin())
  WITH CHECK (app.is_platform_superadmin());

ALTER TABLE app.superadmin_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.superadmin_audit_log FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS superadmin_audit_log_only ON app.superadmin_audit_log;
CREATE POLICY superadmin_audit_log_only ON app.superadmin_audit_log FOR ALL
  USING (app.is_platform_superadmin())
  WITH CHECK (app.is_platform_superadmin());

REVOKE INSERT, UPDATE, DELETE ON app.platform_superadmin FROM hr_app;
REVOKE UPDATE, DELETE ON app.superadmin_audit_log FROM hr_app;

ALTER TABLE app.tenant_features FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_features_modify ON app.tenant_features;
CREATE POLICY tenant_features_modify ON app.tenant_features FOR ALL
  USING (app.is_platform_superadmin())
  WITH CHECK (app.is_platform_superadmin());

ALTER TABLE app.user_credential FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 5. Tighten Phase 2-5 Table RLS (C-2 through C-6)
-- ---------------------------------------------------------------------------

-- Force RLS on 0051 & 0052 tables (already done in 0053, ensured idempotently)
ALTER TABLE branch FORCE ROW LEVEL SECURITY;
ALTER TABLE employee_compensation FORCE ROW LEVEL SECURITY;
ALTER TABLE payroll_run FORCE ROW LEVEL SECURITY;
ALTER TABLE payroll_line_item FORCE ROW LEVEL SECURITY;
ALTER TABLE thirteenth_month_accrual FORCE ROW LEVEL SECURITY;
ALTER TABLE holiday_calendar FORCE ROW LEVEL SECURITY;
ALTER TABLE attendance_shift FORCE ROW LEVEL SECURITY;
ALTER TABLE attendance_record FORCE ROW LEVEL SECURITY;
ALTER TABLE leave_type FORCE ROW LEVEL SECURITY;
ALTER TABLE leave_allocation FORCE ROW LEVEL SECURITY;
ALTER TABLE leave_request FORCE ROW LEVEL SECURITY;
ALTER TABLE app.terminal_credential FORCE ROW LEVEL SECURITY;

-- Configuration / Reference tables: tenant SELECT, HR/Admin write
DROP POLICY IF EXISTS hr_settings_tenant_isolation ON hr_settings;
CREATE POLICY hr_settings_select ON hr_settings FOR SELECT
  USING (org_id = app.current_org_id() OR app.is_platform_superadmin());
CREATE POLICY hr_settings_write ON hr_settings FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS branch_tenant_isolation ON branch;
CREATE POLICY branch_select ON branch FOR SELECT
  USING (org_id = app.current_org_id() OR app.is_platform_superadmin());
CREATE POLICY branch_write ON branch FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS holiday_tenant_isolation ON holiday_calendar;
CREATE POLICY holiday_select ON holiday_calendar FOR SELECT
  USING (org_id = app.current_org_id() OR app.is_platform_superadmin());
CREATE POLICY holiday_write ON holiday_calendar FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS shift_tenant_isolation ON attendance_shift;
CREATE POLICY shift_select ON attendance_shift FOR SELECT
  USING (org_id = app.current_org_id() OR app.is_platform_superadmin());
CREATE POLICY shift_write ON attendance_shift FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS leave_type_tenant_isolation ON leave_type;
CREATE POLICY leave_type_select ON leave_type FOR SELECT
  USING (org_id = app.current_org_id() OR app.is_platform_superadmin());
CREATE POLICY leave_type_write ON leave_type FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS salary_matrix_tenant ON salary_grade_matrix;
CREATE POLICY salary_matrix_select ON salary_grade_matrix FOR SELECT
  USING (org_id = app.current_org_id() OR app.is_platform_superadmin());
CREATE POLICY salary_matrix_write ON salary_grade_matrix FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS service_charge_tenant ON service_charge_pool;
CREATE POLICY service_charge_select ON service_charge_pool FOR SELECT
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());
CREATE POLICY service_charge_write ON service_charge_pool FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

-- Payroll tables: employees read only own records / approved+disbursed runs via payslips; HR/Admin manages all
DROP POLICY IF EXISTS compensation_tenant_read ON employee_compensation;
DROP POLICY IF EXISTS compensation_tenant_modify ON employee_compensation;
CREATE POLICY compensation_select ON employee_compensation FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_hr_or_admin()))
    OR app.is_platform_superadmin()
  );
CREATE POLICY compensation_write ON employee_compensation FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS payroll_run_tenant_isolation ON payroll_run;
CREATE POLICY payroll_run_select ON payroll_run FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (status IN ('approved', 'disbursed') OR app.is_hr_or_admin()))
    OR app.is_platform_superadmin()
  );
CREATE POLICY payroll_run_write ON payroll_run FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS payroll_line_item_read ON payroll_line_item;
DROP POLICY IF EXISTS payroll_line_item_modify ON payroll_line_item;
CREATE POLICY payroll_line_item_select ON payroll_line_item FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_hr_or_admin()))
    OR app.is_platform_superadmin()
  );
CREATE POLICY payroll_line_item_write ON payroll_line_item FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS thirteenth_month_read ON thirteenth_month_accrual;
DROP POLICY IF EXISTS thirteenth_month_modify ON thirteenth_month_accrual;
CREATE POLICY thirteenth_month_select ON thirteenth_month_accrual FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_hr_or_admin()))
    OR app.is_platform_superadmin()
  );
CREATE POLICY thirteenth_month_write ON thirteenth_month_accrual FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS loan_tenant ON employee_loan;
CREATE POLICY loan_select ON employee_loan FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_hr_or_admin()))
    OR app.is_platform_superadmin()
  );
CREATE POLICY loan_write ON employee_loan FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS loan_pay_tenant ON loan_amortization_payment;
CREATE POLICY loan_pay_select ON loan_amortization_payment FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (
      app.is_hr_or_admin()
      OR EXISTS (
        SELECT 1 FROM employee_loan el
         WHERE el.id = loan_amortization_payment.loan_id
           AND el.employee_id = app.current_employee_id()
      )
    ))
    OR app.is_platform_superadmin()
  );
CREATE POLICY loan_pay_write ON loan_amortization_payment FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS entry_item_tenant ON payroll_entry_item;
CREATE POLICY entry_item_select ON payroll_entry_item FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_hr_or_admin()))
    OR app.is_platform_superadmin()
  );
CREATE POLICY entry_item_write ON payroll_entry_item FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS payroll_adjustment_tenant ON payroll_adjustment;
CREATE POLICY payroll_adjustment_select ON payroll_adjustment FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_hr_or_admin()))
    OR app.is_platform_superadmin()
  );
CREATE POLICY payroll_adjustment_write ON payroll_adjustment FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

-- Terminal credentials: HR/Admin only (kiosk punch reads/touches via SECURITY DEFINER)
DROP POLICY IF EXISTS terminal_cred_tenant ON app.terminal_credential;
CREATE POLICY terminal_cred_hr_only ON app.terminal_credential FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

-- Attendance & Leaves: Self + Supervisor/Manager + HR/Admin scoping
DROP POLICY IF EXISTS attendance_read ON attendance_record;
DROP POLICY IF EXISTS attendance_modify ON attendance_record;
CREATE POLICY attendance_select ON attendance_record FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_manager_of(employee_id)))
    OR app.is_platform_superadmin()
  );
CREATE POLICY attendance_insert ON attendance_record FOR INSERT
  WITH CHECK (
    (org_id = app.current_org_id() AND (
      (employee_id = app.current_employee_id() AND status = 'submitted')
      OR app.is_manager_of(employee_id)
    ))
    OR app.is_platform_superadmin()
  );
CREATE POLICY attendance_update ON attendance_record FOR UPDATE
  USING (
    (org_id = app.current_org_id() AND (
      (employee_id = app.current_employee_id() AND status = 'submitted')
      OR app.is_manager_of(employee_id)
    ))
    OR app.is_platform_superadmin()
  )
  WITH CHECK (
    (org_id = app.current_org_id() AND (
      (employee_id = app.current_employee_id() AND status = 'submitted')
      OR app.is_manager_of(employee_id)
    ))
    OR app.is_platform_superadmin()
  );
CREATE POLICY attendance_delete ON attendance_record FOR DELETE
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS roster_tenant ON attendance_roster;
CREATE POLICY roster_select ON attendance_roster FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_manager_of(employee_id)))
    OR app.is_platform_superadmin()
  );
CREATE POLICY roster_write ON attendance_roster FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_manager_of(employee_id)) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_manager_of(employee_id)) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS swap_tenant ON shift_swap_request;
CREATE POLICY swap_select ON shift_swap_request FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (
      requester_employee_id = app.current_employee_id()
      OR target_employee_id = app.current_employee_id()
      OR app.is_manager_of(requester_employee_id)
      OR app.is_manager_of(target_employee_id)
    ))
    OR app.is_platform_superadmin()
  );
CREATE POLICY swap_insert ON shift_swap_request FOR INSERT
  WITH CHECK (
    (org_id = app.current_org_id() AND (requester_employee_id = app.current_employee_id() OR app.is_hr_or_admin()))
    OR app.is_platform_superadmin()
  );
CREATE POLICY swap_update ON shift_swap_request FOR UPDATE
  USING (
    (org_id = app.current_org_id() AND (
      (requester_employee_id = app.current_employee_id() AND status = 'pending')
      OR (target_employee_id = app.current_employee_id() AND status = 'pending')
      OR app.is_manager_of(requester_employee_id)
    ))
    OR app.is_platform_superadmin()
  );

DROP POLICY IF EXISTS comp_off_tenant ON comp_off_ledger;
CREATE POLICY comp_off_select ON comp_off_ledger FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_manager_of(employee_id)))
    OR app.is_platform_superadmin()
  );
CREATE POLICY comp_off_write ON comp_off_ledger FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_manager_of(employee_id)) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_manager_of(employee_id)) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS timesheet_adj_tenant ON timesheet_adjustment_request;
CREATE POLICY timesheet_adj_select ON timesheet_adjustment_request FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_manager_of(employee_id)))
    OR app.is_platform_superadmin()
  );
CREATE POLICY timesheet_adj_insert ON timesheet_adjustment_request FOR INSERT
  WITH CHECK (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_hr_or_admin()))
    OR app.is_platform_superadmin()
  );
CREATE POLICY timesheet_adj_update ON timesheet_adjustment_request FOR UPDATE
  USING (
    (org_id = app.current_org_id() AND app.is_manager_of(employee_id))
    OR app.is_platform_superadmin()
  );

DROP POLICY IF EXISTS trip_tenant ON business_trip_request;
CREATE POLICY trip_select ON business_trip_request FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_manager_of(employee_id)))
    OR app.is_platform_superadmin()
  );
CREATE POLICY trip_insert ON business_trip_request FOR INSERT
  WITH CHECK (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_hr_or_admin()))
    OR app.is_platform_superadmin()
  );
CREATE POLICY trip_update ON business_trip_request FOR UPDATE
  USING (
    (org_id = app.current_org_id() AND app.is_manager_of(employee_id))
    OR app.is_platform_superadmin()
  );

DROP POLICY IF EXISTS memo_tenant ON disciplinary_memo;
CREATE POLICY memo_select ON disciplinary_memo FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_hr_or_admin()))
    OR app.is_platform_superadmin()
  );
CREATE POLICY memo_write ON disciplinary_memo FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS meal_voucher_tenant ON meal_voucher_log;
CREATE POLICY meal_voucher_select ON meal_voucher_log FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_hr_or_admin()))
    OR app.is_platform_superadmin()
  );
CREATE POLICY meal_voucher_write ON meal_voucher_log FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());
CREATE POLICY meal_voucher_self_redeem ON meal_voucher_log FOR UPDATE
  USING (org_id = app.current_org_id() AND employee_id = app.current_employee_id() AND status = 'issued')
  WITH CHECK (org_id = app.current_org_id() AND employee_id = app.current_employee_id() AND status = 'redeemed');

DROP POLICY IF EXISTS leave_allocation_read ON leave_allocation;
DROP POLICY IF EXISTS leave_allocation_modify ON leave_allocation;
CREATE POLICY leave_allocation_select ON leave_allocation FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_manager_of(employee_id)))
    OR app.is_platform_superadmin()
  );
CREATE POLICY leave_allocation_write ON leave_allocation FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS leave_request_read ON leave_request;
DROP POLICY IF EXISTS leave_request_modify ON leave_request;
CREATE POLICY leave_request_select ON leave_request FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_manager_of(employee_id)))
    OR app.is_platform_superadmin()
  );
CREATE POLICY leave_request_insert ON leave_request FOR INSERT
  WITH CHECK (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_hr_or_admin()))
    OR app.is_platform_superadmin()
  );
CREATE POLICY leave_request_update ON leave_request FOR UPDATE
  USING (
    (org_id = app.current_org_id() AND (
      (employee_id = app.current_employee_id() AND status = 'pending')
      OR app.is_manager_of(employee_id)
    ))
    OR app.is_platform_superadmin()
  );
CREATE POLICY leave_request_delete ON leave_request FOR DELETE
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

-- 201 Vault & Merits
DROP POLICY IF EXISTS doc_tenant ON employee_document;
DROP POLICY IF EXISTS employee_document_tenant_isolation ON employee_document;
CREATE POLICY doc_select ON employee_document FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (employee_id IS NULL OR employee_id = app.current_employee_id() OR app.is_hr_or_admin()))
    OR app.is_platform_superadmin()
  );
CREATE POLICY doc_write ON employee_document FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS merit_tenant ON employee_merit_award;
CREATE POLICY merit_select ON employee_merit_award FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_manager_of(employee_id)))
    OR app.is_platform_superadmin()
  );
CREATE POLICY merit_write ON employee_merit_award FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

-- ESS, Offboarding & Operations
DROP POLICY IF EXISTS company_announcement_tenant ON company_announcement;
CREATE POLICY company_announcement_select ON company_announcement FOR SELECT
  USING (org_id = app.current_org_id() OR app.is_platform_superadmin());
CREATE POLICY company_announcement_write ON company_announcement FOR ALL
  USING ((org_id = app.current_org_id() AND (app.is_hr_or_admin() OR app.has_any_role(ARRAY['manager']))) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND (app.is_hr_or_admin() OR app.has_any_role(ARRAY['manager']))) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS ess_profile_request_tenant ON ess_profile_request;
CREATE POLICY ess_profile_request_select ON ess_profile_request FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_hr_or_admin()))
    OR app.is_platform_superadmin()
  );
CREATE POLICY ess_profile_request_insert ON ess_profile_request FOR INSERT
  WITH CHECK (
    (org_id = app.current_org_id() AND employee_id = app.current_employee_id())
    OR app.is_platform_superadmin()
  );
CREATE POLICY ess_profile_request_update ON ess_profile_request FOR UPDATE
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS offboarding_case_tenant ON offboarding_case;
CREATE POLICY offboarding_case_select ON offboarding_case FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_hr_or_admin()))
    OR app.is_platform_superadmin()
  );
CREATE POLICY offboarding_case_write ON offboarding_case FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS offboarding_clearance_tenant ON offboarding_clearance_item;
CREATE POLICY offboarding_clearance_select ON offboarding_clearance_item FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (
      app.is_hr_or_admin()
      OR EXISTS (
        SELECT 1 FROM offboarding_case oc
         WHERE oc.id = offboarding_clearance_item.offboarding_case_id
           AND oc.employee_id = app.current_employee_id()
      )
    ))
    OR app.is_platform_superadmin()
  );
CREATE POLICY offboarding_clearance_write ON offboarding_clearance_item FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_hr_or_admin()) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS expense_claim_tenant ON expense_claim;
CREATE POLICY expense_claim_select ON expense_claim FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_manager_of(employee_id)))
    OR app.is_platform_superadmin()
  );
CREATE POLICY expense_claim_insert ON expense_claim FOR INSERT
  WITH CHECK (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_hr_or_admin()))
    OR app.is_platform_superadmin()
  );
CREATE POLICY expense_claim_update ON expense_claim FOR UPDATE
  USING ((org_id = app.current_org_id() AND app.is_manager_of(employee_id)) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS company_asset_tenant ON company_asset;
CREATE POLICY company_asset_select ON company_asset FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (assigned_to = app.current_employee_id() OR app.is_hr_or_admin() OR app.has_any_role(ARRAY['manager'])))
    OR app.is_platform_superadmin()
  );
CREATE POLICY company_asset_write ON company_asset FOR ALL
  USING ((org_id = app.current_org_id() AND (app.is_hr_or_admin() OR app.has_any_role(ARRAY['manager']))) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND (app.is_hr_or_admin() OR app.has_any_role(ARRAY['manager']))) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS employee_training_tenant ON employee_training;
CREATE POLICY employee_training_select ON employee_training FOR SELECT
  USING (
    (org_id = app.current_org_id() AND (employee_id = app.current_employee_id() OR app.is_manager_of(employee_id)))
    OR app.is_platform_superadmin()
  );
CREATE POLICY employee_training_write ON employee_training FOR ALL
  USING ((org_id = app.current_org_id() AND app.is_manager_of(employee_id)) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND app.is_manager_of(employee_id)) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS job_requisition_tenant ON job_requisition;
CREATE POLICY job_requisition_select ON job_requisition FOR SELECT
  USING ((org_id = app.current_org_id() AND (app.is_hr_or_admin() OR app.has_any_role(ARRAY['manager']))) OR app.is_platform_superadmin());
CREATE POLICY job_requisition_write ON job_requisition FOR ALL
  USING ((org_id = app.current_org_id() AND (app.is_hr_or_admin() OR app.has_any_role(ARRAY['manager']))) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND (app.is_hr_or_admin() OR app.has_any_role(ARRAY['manager']))) OR app.is_platform_superadmin());

DROP POLICY IF EXISTS job_applicant_tenant ON job_applicant;
CREATE POLICY job_applicant_select ON job_applicant FOR SELECT
  USING ((org_id = app.current_org_id() AND (app.is_hr_or_admin() OR app.has_any_role(ARRAY['manager']))) OR app.is_platform_superadmin());
CREATE POLICY job_applicant_write ON job_applicant FOR ALL
  USING ((org_id = app.current_org_id() AND (app.is_hr_or_admin() OR app.has_any_role(ARRAY['manager']))) OR app.is_platform_superadmin())
  WITH CHECK ((org_id = app.current_org_id() AND (app.is_hr_or_admin() OR app.has_any_role(ARRAY['manager']))) OR app.is_platform_superadmin());

COMMIT;
