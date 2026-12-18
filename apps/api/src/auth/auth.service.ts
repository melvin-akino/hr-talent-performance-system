import { Injectable, UnauthorizedException, BadRequestException, NotFoundException } from '@nestjs/common';
import { SignJWT } from 'jose';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import { DbService, type RequestContext } from '../db/db.service';
import { config } from '../config/config';
import { verifyPasswordConstantTime, hashPassword } from '../common/crypto';
import { HR_ADMIN_ROLES, requireRoles } from '../common/roles';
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

  private sha256Hex(raw: string): string {
    return createHash('sha256').update(raw, 'utf8').digest('hex');
  }

  private resolvePortalBaseUrl(origin?: string): string {
    if (origin && /^https?:\/\//i.test(origin.trim())) {
      return origin.trim().replace(/\/+$/, '');
    }
    if (config.PUBLIC_URL) {
      return config.PUBLIC_URL.replace(/\/+$/, '');
    }
    return 'http://localhost:5173';
  }

  private generateTemporaryPassword(): string {
    // 16-char readable high-entropy passphrase avoiding ambiguous chars
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*';
    const bytes = randomBytes(16);
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
      out += alphabet[bytes[i]! % alphabet.length];
    }
    return out;
  }

  private async trySendAuthEmail(to: string, subject: string, text: string): Promise<boolean> {
    if (!config.SMTP_HOST) return false;
    try {
      const transporter = nodemailer.createTransport({
        host: config.SMTP_HOST,
        port: config.SMTP_PORT,
        secure: config.SMTP_PORT === 465,
        ignoreTLS: config.SMTP_IGNORE_TLS,
        ...(config.SMTP_USER
          ? { auth: { user: config.SMTP_USER, pass: config.SMTP_PASSWORD ?? '' } }
          : {}),
      });
      await transporter.sendMail({
        from: config.MAIL_FROM,
        to,
        subject,
        text,
      });
      return true;
    } catch (err) {
      logger.warn({ err: (err as Error).message }, 'auth email send failed (non-fatal)');
      return false;
    }
  }

  async requestPasswordReset(
    email: string,
    origin?: string,
  ): Promise<{ message: string }> {
    const requestId = randomUUID();
    const cleanEmail = email.trim().toLowerCase();

    const target = await this.db.withSystemContext(requestId, async (client) => {
      const res = await client.query<{
        employee_id: string;
        org_id: string;
        email: string;
        first_name: string;
        org_name: string;
      }>(`SELECT * FROM app.lookup_employee_for_reset_request($1)`, [cleanEmail]);
      return res.rows[0] ?? null;
    });

    if (target && target.email) {
      const rawToken = randomBytes(32).toString('base64url');
      const tokenHash = this.sha256Hex(rawToken);
      await this.db.withSystemContext(requestId, async (client) => {
        await client.query(
          `SELECT app.create_password_reset_token($1, $2, $3, 'reset', 60, NULL)`,
          [target.org_id, target.employee_id, tokenHash],
        );
      });
      const resetUrl = `${this.resolvePortalBaseUrl(origin)}/reset-password#token=${rawToken}`;
      await this.trySendAuthEmail(
        target.email,
        `${target.org_name} — Reset your portal password`,
        `Hello ${target.first_name},\n\nUse this one-time link (valid for 60 minutes) to set a new password:\n${resetUrl}\n\nIf you did not request this, you can safely ignore this email.`,
      );
    }

    return {
      message: 'If an active account matches that email, a password reset link has been sent.',
    };
  }

  async resetPasswordWithToken(token: string, newPassword: string): Promise<{ reset: true }> {
    const cleanToken = token.trim();
    if (!cleanToken) {
      throw new BadRequestException('Reset link is invalid or has expired');
    }
    const tokenHash = this.sha256Hex(cleanToken);
    const newHash = await hashPassword(newPassword);
    const requestId = randomUUID();

    const consumed = await this.db.withSystemContext(requestId, async (client) => {
      const res = await client.query<{ employee_id: string; org_id: string; email: string }>(
        `SELECT * FROM app.consume_password_reset_token($1, $2)`,
        [tokenHash, newHash],
      );
      return res.rows[0] ?? null;
    });

    if (!consumed) {
      throw new BadRequestException('Reset link is invalid or has expired');
    }

    return { reset: true };
  }

  async listCredentialStatuses(ctx: RequestContext) {
    return this.db.withContext(ctx, async (client) => {
      await requireRoles(client, ctx, HR_ADMIN_ROLES, 'Only HR Administrators can inspect portal login statuses');
      const orgId = (
        await client.query<{ org_id: string }>('SELECT app.current_org_id() AS org_id')
      ).rows[0]?.org_id;
      if (!orgId) return [];
      const res = await client.query<{
        employee_id: string;
        has_credential: boolean;
        email: string | null;
        is_verified: boolean;
        must_change_password: boolean;
        last_login_at: string | null;
      }>(`SELECT * FROM app.list_credential_statuses_for_org($1)`, [orgId]);
      return res.rows.map((r) => ({
        employeeId: r.employee_id,
        hasCredential: r.has_credential,
        email: r.email,
        isVerified: r.is_verified,
        mustChangePassword: r.must_change_password,
        lastLoginAt: r.last_login_at,
      }));
    });
  }

  async provisionEmployeeCredential(
    ctx: RequestContext,
    dto: {
      employeeId: string;
      email?: string | undefined;
      mode?: 'invite_link' | 'temp_password' | undefined;
      temporaryPassword?: string | undefined;
    },
    origin?: string,
  ) {
    const mode = dto.mode ?? 'invite_link';
    return this.db.withContext(ctx, async (client) => {
      await requireRoles(client, ctx, HR_ADMIN_ROLES, 'Only HR Administrators can provision portal logins');
      const empRes = await client.query<{
        id: string;
        org_id: string;
        first_name: string;
        last_name: string;
        work_email: string | null;
        status: string;
        org_name: string;
      }>(
        `SELECT e.id, e.org_id, e.first_name, e.last_name, e.work_email, e.status::text,
                o.name AS org_name
           FROM employee e
           JOIN organization o ON o.id = e.org_id
          WHERE e.id = $1 AND e.deleted_at IS NULL`,
        [dto.employeeId],
      );
      const emp = empRes.rows[0];
      if (!emp) throw new NotFoundException('Employee not found');
      if (emp.status === 'separated') {
        throw new BadRequestException('Cannot provision login for a separated employee');
      }

      const loginEmail = (dto.email ?? emp.work_email ?? '').trim().toLowerCase();
      if (!loginEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(loginEmail)) {
        throw new BadRequestException('A valid work email is required to provision a login');
      }

      const tempPassword =
        mode === 'temp_password'
          ? dto.temporaryPassword || this.generateTemporaryPassword()
          : randomBytes(24).toString('base64url');
      const pwHash = await hashPassword(tempPassword);

      try {
        await client.query(
          `SELECT * FROM app.provision_employee_credential($1, $2, $3, $4, TRUE)`,
          [emp.org_id, emp.id, loginEmail, pwHash],
        );
      } catch (err: any) {
        if (err?.code === '23505') {
          throw new BadRequestException('That email is already linked to another user account');
        }
        throw err;
      }

      const baseUrl = this.resolvePortalBaseUrl(origin);
      if (mode === 'temp_password') {
        const emailSent = await this.trySendAuthEmail(
          loginEmail,
          `${emp.org_name} — Your Portal Login Credentials`,
          `Hello ${emp.first_name},\n\nYour employee portal account has been activated.\nSign in at: ${baseUrl}/login\nEmail: ${loginEmail}\nTemporary Password: ${tempPassword}\n\nYou will be required to change your password on first login.`,
        );
        return {
          employeeId: emp.id,
          email: loginEmail,
          mode,
          temporaryPassword: tempPassword,
          mustChangePassword: true,
          emailSent,
        };
      }

      const rawToken = randomBytes(32).toString('base64url');
      const tokenHash = this.sha256Hex(rawToken);
      const tokRes = await client.query<{ expires_at: string }>(
        `SELECT app.create_password_reset_token($1, $2, $3, 'invite', 4320, $4) AS expires_at`,
        [emp.org_id, emp.id, tokenHash, ctx.employeeId],
      );
      const setupUrl = `${baseUrl}/reset-password#token=${rawToken}`;
      const emailSent = await this.trySendAuthEmail(
        loginEmail,
        `${emp.org_name} — Activate Your HR Portal Account`,
        `Hello ${emp.first_name},\n\nAn HR portal account has been created for you. Set your password using this one-time link (valid for 72 hours):\n${setupUrl}`,
      );
      return {
        employeeId: emp.id,
        email: loginEmail,
        mode,
        setupUrl,
        expiresAt: tokRes.rows[0]?.expires_at ?? null,
        emailSent,
      };
    });
  }

  async bulkProvisionCredentials(
    ctx: RequestContext,
    dto: {
      employeeIds?: string[] | undefined;
      mode?: 'invite_link' | 'temp_password' | undefined;
    },
    origin?: string,
  ) {
    const mode = dto.mode ?? 'invite_link';
    return this.db.withContext(ctx, async (client) => {
      await requireRoles(client, ctx, HR_ADMIN_ROLES, 'Only HR Administrators can bulk-provision portal logins');
      const orgId = (
        await client.query<{ org_id: string }>('SELECT app.current_org_id() AS org_id')
      ).rows[0]?.org_id;
      if (!orgId) throw new BadRequestException('Organization context unavailable');

      const statuses = await client.query<{
        employee_id: string;
        has_credential: boolean;
      }>(`SELECT employee_id, has_credential FROM app.list_credential_statuses_for_org($1)`, [orgId]);
      const hasCredSet = new Set(statuses.rows.filter((s) => s.has_credential).map((s) => s.employee_id));

      const params: unknown[] = [];
      let idFilter = '';
      if (dto.employeeIds && dto.employeeIds.length > 0) {
        params.push(dto.employeeIds);
        idFilter = 'AND e.id = ANY($1::uuid[])';
      }

      const emps = await client.query<{
        id: string;
        employee_no: string;
        first_name: string;
        last_name: string;
        work_email: string | null;
        status: string;
        org_name: string;
      }>(
        `SELECT e.id, e.employee_no, e.first_name, e.last_name, e.work_email, e.status::text, o.name AS org_name
           FROM employee e
           JOIN organization o ON o.id = e.org_id
          WHERE e.org_id = app.current_org_id()
            AND e.deleted_at IS NULL
            AND e.status <> 'separated'
            ${idFilter}
          ORDER BY e.last_name ASC, e.first_name ASC
          LIMIT 200`,
        params,
      );

      const baseUrl = this.resolvePortalBaseUrl(origin);
      const results: Array<{
        employeeId: string;
        employeeNo: string;
        name: string;
        email: string | null;
        status: 'provisioned' | 'skipped';
        reason?: string;
        setupUrl?: string;
        temporaryPassword?: string;
        emailSent?: boolean;
      }> = [];

      let provisionedCount = 0;
      let skippedCount = 0;

      for (const emp of emps.rows) {
        if (hasCredSet.has(emp.id)) {
          skippedCount++;
          results.push({
            employeeId: emp.id,
            employeeNo: emp.employee_no,
            name: `${emp.first_name} ${emp.last_name}`,
            email: emp.work_email,
            status: 'skipped',
            reason: 'Already has portal login',
          });
          continue;
        }
        const cleanEmail = (emp.work_email ?? '').trim().toLowerCase();
        if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
          skippedCount++;
          results.push({
            employeeId: emp.id,
            employeeNo: emp.employee_no,
            name: `${emp.first_name} ${emp.last_name}`,
            email: emp.work_email,
            status: 'skipped',
            reason: 'Missing or invalid work email',
          });
          continue;
        }

        const tempPw = mode === 'temp_password' ? this.generateTemporaryPassword() : randomBytes(24).toString('base64url');
        const pwHash = await hashPassword(tempPw);
        try {
          await client.query(
            `SELECT * FROM app.provision_employee_credential($1, $2, $3, $4, TRUE)`,
            [orgId, emp.id, cleanEmail, pwHash],
          );
        } catch (err: any) {
          if (err?.code === '23505') {
            skippedCount++;
            results.push({
              employeeId: emp.id,
              employeeNo: emp.employee_no,
              name: `${emp.first_name} ${emp.last_name}`,
              email: cleanEmail,
              status: 'skipped',
              reason: 'Email already used by another account',
            });
            continue;
          }
          throw err;
        }

        provisionedCount++;
        if (mode === 'temp_password') {
          const emailSent = await this.trySendAuthEmail(
            cleanEmail,
            `${emp.org_name} — Your Portal Login Credentials`,
            `Hello ${emp.first_name},\n\nSign in at: ${baseUrl}/login\nEmail: ${cleanEmail}\nTemporary Password: ${tempPw}\n\nYou will be asked to set a new password upon sign in.`,
          );
          results.push({
            employeeId: emp.id,
            employeeNo: emp.employee_no,
            name: `${emp.first_name} ${emp.last_name}`,
            email: cleanEmail,
            status: 'provisioned',
            temporaryPassword: tempPw,
            emailSent,
          });
        } else {
          const rawToken = randomBytes(32).toString('base64url');
          const tokenHash = this.sha256Hex(rawToken);
          await client.query(
            `SELECT app.create_password_reset_token($1, $2, $3, 'invite', 4320, $4)`,
            [orgId, emp.id, tokenHash, ctx.employeeId],
          );
          const setupUrl = `${baseUrl}/reset-password#token=${rawToken}`;
          const emailSent = await this.trySendAuthEmail(
            cleanEmail,
            `${emp.org_name} — Activate Your HR Portal Account`,
            `Hello ${emp.first_name},\n\nSet your portal password using this one-time link (valid for 72 hours):\n${setupUrl}`,
          );
          results.push({
            employeeId: emp.id,
            employeeNo: emp.employee_no,
            name: `${emp.first_name} ${emp.last_name}`,
            email: cleanEmail,
            status: 'provisioned',
            setupUrl,
            emailSent,
          });
        }
      }

      return { provisionedCount, skippedCount, mode, results };
    });
  }

  async adminResetEmployeePassword(
    ctx: RequestContext,
    dto: {
      employeeId: string;
      mode?: 'reset_link' | 'temp_password' | undefined;
    },
    origin?: string,
  ) {
    const mode = dto.mode ?? 'reset_link';
    return this.db.withContext(ctx, async (client) => {
      await requireRoles(client, ctx, HR_ADMIN_ROLES, 'Only HR Administrators can reset employee credentials');
      const empRes = await client.query<{
        id: string;
        org_id: string;
        first_name: string;
        work_email: string | null;
        status: string;
        org_name: string;
      }>(
        `SELECT e.id, e.org_id, e.first_name, e.work_email, e.status::text, o.name AS org_name
           FROM employee e
           JOIN organization o ON o.id = e.org_id
          WHERE e.id = $1 AND e.deleted_at IS NULL`,
        [dto.employeeId],
      );
      const emp = empRes.rows[0];
      if (!emp) throw new NotFoundException('Employee not found');
      if (emp.status === 'separated') {
        throw new BadRequestException('Cannot reset login for a separated employee');
      }

      const credStatusRes = await client.query<{ employee_id: string; email: string | null }>(
        `SELECT employee_id, email FROM app.list_credential_statuses_for_org($1) WHERE employee_id = $2`,
        [emp.org_id, emp.id],
      );
      const targetEmail = (credStatusRes.rows[0]?.email ?? emp.work_email ?? '').trim().toLowerCase();
      if (!targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
        throw new BadRequestException('Employee has no valid login or work email configured');
      }

      const baseUrl = this.resolvePortalBaseUrl(origin);
      if (mode === 'temp_password') {
        const tempPassword = this.generateTemporaryPassword();
        const pwHash = await hashPassword(tempPassword);
        await client.query(
          `SELECT * FROM app.provision_employee_credential($1, $2, $3, $4, TRUE)`,
          [emp.org_id, emp.id, targetEmail, pwHash],
        );
        // Invalidate any older pending invite/reset tokens
        await client.query(
          `SELECT app.create_password_reset_token($1, $2, $3, 'reset', 1, $4)`,
          [emp.org_id, emp.id, this.sha256Hex(randomBytes(32).toString('hex')), ctx.employeeId],
        );
        const emailSent = await this.trySendAuthEmail(
          targetEmail,
          `${emp.org_name} — Your Temporary Password`,
          `Hello ${emp.first_name},\n\nYour password has been reset by HR.\nSign in at: ${baseUrl}/login\nEmail: ${targetEmail}\nTemporary Password: ${tempPassword}\n\nYou will be asked to choose a new password immediately.`,
        );
        return {
          employeeId: emp.id,
          email: targetEmail,
          mode,
          temporaryPassword: tempPassword,
          mustChangePassword: true,
          emailSent,
        };
      }

      const rawToken = randomBytes(32).toString('base64url');
      const tokenHash = this.sha256Hex(rawToken);
      const tokRes = await client.query<{ expires_at: string }>(
        `SELECT app.create_password_reset_token($1, $2, $3, 'reset', 1440, $4) AS expires_at`,
        [emp.org_id, emp.id, tokenHash, ctx.employeeId],
      );
      const resetUrl = `${baseUrl}/reset-password#token=${rawToken}`;
      const emailSent = await this.trySendAuthEmail(
        targetEmail,
        `${emp.org_name} — Reset Your HR Portal Password`,
        `Hello ${emp.first_name},\n\nUse this one-time link (valid for 24 hours) to reset your portal password:\n${resetUrl}`,
      );
      return {
        employeeId: emp.id,
        email: targetEmail,
        mode,
        resetUrl,
        expiresAt: tokRes.rows[0]?.expires_at ?? null,
        emailSent,
      };
    });
  }
}
