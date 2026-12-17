import { Injectable, UnauthorizedException, BadRequestException } from '@nestjs/common';
import { SignJWT } from 'jose';
import { randomUUID } from 'node:crypto';
import { DbService } from '../db/db.service';
import { config } from '../config/config';
import { verifyPasswordConstantTime, hashPassword } from '../common/crypto';
import { logger } from '../common/logger';

export interface TenantFeatures {
  feature_core_hr: boolean;
  feature_performance: boolean;
  feature_kpis: boolean;
  feature_peer_reviews: boolean;
  feature_competencies_pip: boolean;
  feature_leave_management: boolean;
  feature_time_attendance: boolean;
  feature_ph_payroll: boolean;
  feature_bank_disbursement: boolean;
  feature_bir_statutory_gen: boolean;
  package_preset?: string;
  hidden_menu_items?: string[];
}

@Injectable()
export class AuthService {
  private readonly secretKey = config.JWT_SECRET ? new TextEncoder().encode(config.JWT_SECRET) : null;

  constructor(private readonly db: DbService) {}

  async login(email: string, pass: string): Promise<{
    token: string;
    mustChangePassword: boolean;
    employee: { id: string; firstName: string; lastName: string; email: string; employeeNo: string };
    organization: { id: string; name: string; code: string; slug: string; status: string; planTier: string };
    roles: string[];
    features: TenantFeatures;
  }> {
    if (!this.secretKey) {
      throw new UnauthorizedException('Native password login is disabled');
    }

    const trimmedEmail = email.trim().toLowerCase();
    const requestId = randomUUID();

    const record = await this.db.withSystemContext(requestId, async (client) => {
      const res = await client.query<{
        employee_id: string;
        org_id: string;
        password_hash: string;
        is_verified: boolean;
        first_name: string;
        last_name: string;
        employee_no: string;
        work_email: string;
        org_name: string;
        org_code: string;
        org_slug: string;
        org_status: string;
        org_plan_tier: string;
      }>(
        `SELECT * FROM app.lookup_user_for_auth($1)`,
        [trimmedEmail],
      );
      return res.rows[0] ?? null;
    });

    const validPass = await verifyPasswordConstantTime(pass, record?.password_hash);
    if (!record || !validPass || !record.is_verified) {
      logger.warn({ reason: record ? 'invalid_password' : 'not_found' }, 'login failed');
      throw new UnauthorizedException('Invalid email or password');
    }

    if (record.org_status === 'suspended' || record.org_status === 'cancelled') {
      throw new UnauthorizedException('Company account is inactive. Please contact platform administrator.');
    }

    // Fetch user roles, password lifecycle state & active tenant features
    const { roles, features, mustChangePassword } = await this.db.withSystemContext(requestId, async (client) => {
      // 1. Roles
      const roleRes = await client.query<{ code: string }>(
        `SELECT code FROM app.get_user_roles_for_auth($1, $2)`,
        [record.employee_id, record.org_id],
      );

      // 2. Features
      const featRes = await client.query<TenantFeatures>(
        `SELECT * FROM app.get_tenant_features_for_auth($1)`,
        [record.org_id],
      );

      // 3. Password lifecycle flag
      const pwStateRes = await client.query<{ must_change_password: boolean }>(
        `SELECT must_change_password FROM app.get_user_password_state($1)`,
        [record.employee_id],
      );

      // Update last login
      await client.query(`SELECT app.record_user_login($1)`, [record.employee_id]);

      return {
        roles: roleRes.rows.map((r) => r.code),
        mustChangePassword: pwStateRes.rows[0]?.must_change_password ?? false,
        features: featRes.rows[0] ?? {
          feature_core_hr: true,
          feature_performance: true,
          feature_kpis: true,
          feature_peer_reviews: false,
          feature_competencies_pip: false,
          feature_leave_management: false,
          feature_time_attendance: false,
          feature_ph_payroll: false,
          feature_bank_disbursement: false,
          feature_bir_statutory_gen: false,
        },
      };
    });

    // Sign native SaaS JWT
    const token = await new SignJWT({
      email: trimmedEmail,
      orgId: record.org_id,
      roles,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(record.employee_id)
      .setIssuer('hr-saas')
      .setAudience('hr-system')
      .setIssuedAt()
      .setExpirationTime('24h')
      .sign(this.secretKey);

    return {
      token,
      mustChangePassword,
      employee: {
        id: record.employee_id,
        firstName: record.first_name,
        lastName: record.last_name,
        email: record.work_email,
        employeeNo: record.employee_no,
      },
      organization: {
        id: record.org_id,
        name: record.org_name,
        code: record.org_code,
        slug: record.org_slug,
        status: record.org_status,
        planTier: record.org_plan_tier,
      },
      roles,
      features,
    };
  }

  async getMe(employeeId: string, requestId: string) {
    return this.db.withContext({ employeeId, requestId }, async (client) => {
      const empRes = await client.query(
        `SELECT e.id, e.org_id, e.first_name, e.last_name, e.work_email, e.employee_no,
                o.name AS org_name, o.code AS org_code, o.slug AS org_slug,
                o.status AS org_status, o.plan_tier AS org_plan_tier
           FROM employee e
           JOIN organization o ON o.id = e.org_id
          WHERE e.id = $1 AND e.deleted_at IS NULL`,
        [employeeId],
      );

      const emp = empRes.rows[0];
      if (!emp) throw new UnauthorizedException('Employee record not found');

      const roleRes = await client.query<{ code: string }>(
        `SELECT DISTINCT r.code
           FROM role_assignment ra
           JOIN app_role r ON r.id = ra.role_id
          WHERE ra.employee_id = $1
            AND ra.effective_from <= CURRENT_DATE
            AND (ra.effective_to IS NULL OR CURRENT_DATE < ra.effective_to)`,
        [employeeId],
      );

      const featRes = await client.query<TenantFeatures>(
        `SELECT feature_core_hr, feature_performance, feature_kpis,
                feature_peer_reviews, feature_competencies_pip,
                feature_leave_management, feature_time_attendance,
                feature_ph_payroll, feature_bank_disbursement, feature_bir_statutory_gen,
                package_preset, hidden_menu_items
           FROM app.tenant_features
          WHERE org_id = $1`,
        [emp.org_id],
      );

      const pwStateRes = await client.query<{ must_change_password: boolean }>(
        `SELECT must_change_password FROM app.get_user_password_state($1)`,
        [employeeId],
      );

      return {
        id: emp.id,
        firstName: emp.first_name,
        lastName: emp.last_name,
        email: emp.work_email,
        employeeNo: emp.employee_no,
        mustChangePassword: pwStateRes.rows[0]?.must_change_password ?? false,
        organization: {
          id: emp.org_id,
          name: emp.org_name,
          code: emp.org_code,
          slug: emp.org_slug,
          status: emp.org_status,
          planTier: emp.org_plan_tier,
        },
        roles: roleRes.rows.map((r) => r.code),
        features: featRes.rows[0],
      };
    });
  }

  async changePassword(
    employeeId: string,
    currentPassword: string,
    newPassword: string,
    requestId: string,
  ): Promise<{ updated: true }> {
    if (currentPassword === newPassword) {
      throw new BadRequestException('New password must be different from your current password');
    }

    const state = await this.db.withSystemContext(requestId, async (client) => {
      const res = await client.query<{
        employee_id: string;
        password_hash: string;
        is_verified: boolean;
      }>(`SELECT employee_id, password_hash, is_verified FROM app.get_user_password_state($1)`, [
        employeeId,
      ]);
      return res.rows[0] ?? null;
    });

    const matches = await verifyPasswordConstantTime(currentPassword, state?.password_hash);
    if (!state || !state.is_verified || !matches) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    const newHash = await hashPassword(newPassword);
    const updated = await this.db.withSystemContext(requestId, async (client) => {
      const res = await client.query<{ updated: boolean }>(
        `SELECT app.update_own_password($1, $2) AS updated`,
        [employeeId, newHash],
      );
      return Boolean(res.rows[0]?.updated);
    });

    if (!updated) {
      throw new BadRequestException('Unable to update password for inactive credential');
    }

    return { updated: true };
  }
}
