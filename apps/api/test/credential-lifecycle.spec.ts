import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { startHarness, type Harness } from './support/http-harness';
import { hashPassword } from '../src/common/crypto';

describe('Employee Credential Provisioning, Password Reset & First-Login Lifecycle', () => {
  let h: Harness;
  let superadminToken: string;
  let orgId: string;
  let hrToken: string;

  let empInviteId: string;
  let empInviteEmail = `cred-inv-${randomUUID().slice(0, 6)}@cred-test.ph`;
  let empTempId: string;
  let empTempEmail = `cred-tmp-${randomUUID().slice(0, 6)}@cred-test.ph`;
  let empBulkId: string;
  let empBulkEmail = `cred-bulk-${randomUUID().slice(0, 6)}@cred-test.ph`;
  let empNoEmailId: string;

  const superEmail = `cred-super-${randomUUID().slice(0, 6)}@summitlogic.io`;
  const superPass = 'SuperSecret999!';
  const hrEmail = `cred-hr-${randomUUID().slice(0, 6)}@cred-test.ph`;
  const hrPass = 'HrAdminStrongPass123!';
  const orgCode = `CRD${Math.floor(100 + Math.random() * 900)}`;

  beforeAll(async () => {
    h = await startHarness();

    await h.admin.query(
      `INSERT INTO app.platform_superadmin (email, password_hash, full_name, is_active)
       VALUES ($1, $2, 'Cred Test Superadmin', TRUE)`,
      [superEmail.toLowerCase(), await hashPassword(superPass)],
    );

    const saLogin = await request(h.url)
      .post('/superadmin/auth/login')
      .send({ email: superEmail, password: superPass });
    expect(saLogin.status).toBe(201);
    superadminToken = saLogin.body.token;

    const tenantRes = await request(h.url)
      .post('/superadmin/tenants')
      .set('Authorization', `Bearer ${superadminToken}`)
      .send({
        companyName: 'Credential Lifecycle Corp',
        code: orgCode,
        adminEmail: hrEmail,
        adminPassword: hrPass,
        adminFirstName: 'Helen',
        adminLastName: 'HRAdmin',
        planTier: 'enterprise',
        maxEmployees: 100,
        features: { feature_core_hr: true, feature_performance: true },
      });
    expect(tenantRes.status).toBe(201);
    orgId = tenantRes.body.tenant.id;

    const hrLogin = await request(h.url)
      .post('/auth/login')
      .send({ email: hrEmail, password: hrPass });
    expect(hrLogin.status).toBe(201);
    hrToken = hrLogin.body.token;

    // Seed employees created via HR/import without portal credentials yet
    const insEmp = async (no: string, first: string, last: string, email: string | null) => {
      const r = await h.admin.query<{ id: string }>(
        `INSERT INTO employee (org_id, employee_no, first_name, last_name, work_email, hired_on, status)
         VALUES ($1, $2, $3, $4, $5, CURRENT_DATE, 'active')
         RETURNING id`,
        [orgId, no, first, last, email],
      );
      return r.rows[0]!.id;
    };

    empInviteId = await insEmp('CRD-001', 'Ivy', 'Invite', empInviteEmail);
    empTempId = await insEmp('CRD-002', 'Tom', 'TempPass', empTempEmail);
    empBulkId = await insEmp('CRD-003', 'Bea', 'BulkUser', empBulkEmail);
    empNoEmailId = await insEmp('CRD-004', 'Ned', 'NoEmail', null);
  }, 120_000);

  afterAll(async () => {
    await h?.stop();
  });

  it('provisions an employee via one-time setup link, activates baseline role, and rejects token replay', async () => {
    const provRes = await request(h.url)
      .post('/auth/credentials/provision')
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ employeeId: empInviteId, mode: 'invite_link' });

    expect(provRes.status).toBe(201);
    expect(provRes.body.email).toBe(empInviteEmail.toLowerCase());
    expect(provRes.body.setupUrl).toContain('/reset-password#token=');

    const rawToken = provRes.body.setupUrl.split('#token=')[1] as string;
    expect(rawToken.length).toBeGreaterThan(20);

    const userPassword = 'MyFirstPersonalPass123!';
    const resetRes = await request(h.url)
      .post('/auth/reset-password')
      .send({ token: rawToken, newPassword: userPassword });
    expect(resetRes.status).toBe(201);
    expect(resetRes.body.reset).toBe(true);

    // Replaying the same single-use token must fail with 400
    const replayRes = await request(h.url)
      .post('/auth/reset-password')
      .send({ token: rawToken, newPassword: 'AnotherPassword123!' });
    expect(replayRes.status).toBe(400);

    // Employee logs in cleanly and has baseline 'employee' role & mustChangePassword=false
    const empLogin = await request(h.url)
      .post('/auth/login')
      .send({ email: empInviteEmail, password: userPassword });
    expect(empLogin.status).toBe(201);
    expect(empLogin.body.mustChangePassword).toBe(false);
    expect(empLogin.body.roles).toContain('employee');
    const empToken = empLogin.body.token;

    // Non-HR plain employee must be blocked (403) from all credential admin routes
    for (const [method, path, body] of [
      ['get', '/auth/credentials/status', undefined],
      ['post', '/auth/credentials/provision', { employeeId: empTempId, mode: 'invite_link' }],
      ['post', '/auth/credentials/bulk-provision', { mode: 'invite_link' }],
      ['post', '/auth/credentials/reset', { employeeId: empTempId, mode: 'reset_link' }],
    ] as const) {
      const req = (request(h.url) as any)[method](path).set('Authorization', `Bearer ${empToken}`);
      const r = body ? await req.send(body) : await req;
      expect(r.status).toBe(403);
    }
  });

  it('provisions temporary password with mustChangePassword=true and clears flag on POST /auth/change-password', async () => {
    const provRes = await request(h.url)
      .post('/auth/credentials/provision')
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ employeeId: empTempId, mode: 'temp_password' });

    expect(provRes.status).toBe(201);
    expect(provRes.body.mustChangePassword).toBe(true);
    const tempPw = provRes.body.temporaryPassword as string;
    expect(tempPw.length).toBeGreaterThanOrEqual(12);

    const loginRes = await request(h.url)
      .post('/auth/login')
      .send({ email: empTempEmail, password: tempPw });
    expect(loginRes.status).toBe(201);
    expect(loginRes.body.mustChangePassword).toBe(true);
    const empToken = loginRes.body.token;

    const meBefore = await request(h.url)
      .get('/employees/me')
      .set('Authorization', `Bearer ${empToken}`);
    expect(meBefore.status).toBe(200);
    expect(meBefore.body.mustChangePassword).toBe(true);

    const finalPw = 'UpdatedPermanentPw2026!';
    const chgRes = await request(h.url)
      .post('/auth/change-password')
      .set('Authorization', `Bearer ${empToken}`)
      .send({ currentPassword: tempPw, newPassword: finalPw });
    expect(chgRes.status).toBe(201);

    const meAfter = await request(h.url)
      .get('/employees/me')
      .set('Authorization', `Bearer ${empToken}`);
    expect(meAfter.status).toBe(200);
    expect(meAfter.body.mustChangePassword).toBe(false);
  });

  it('bulk-provisions eligible unprovisioned employees while skipping existing and no-email staff', async () => {
    const bulkRes = await request(h.url)
      .post('/auth/credentials/bulk-provision')
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ mode: 'invite_link' });

    expect(bulkRes.status).toBe(201);
    expect(bulkRes.body.provisionedCount).toBe(1); // empBulkId only
    expect(bulkRes.body.skippedCount).toBeGreaterThanOrEqual(3); // hr, empInvite, empTemp, empNoEmail

    const bulkRow = (bulkRes.body.results as any[]).find((r) => r.employeeId === empBulkId);
    expect(bulkRow?.status).toBe('provisioned');
    expect(bulkRow?.setupUrl).toContain('/reset-password#token=');

    const noEmailRow = (bulkRes.body.results as any[]).find((r) => r.employeeId === empNoEmailId);
    expect(noEmailRow?.status).toBe('skipped');

    const statusRes = await request(h.url)
      .get('/auth/credentials/status')
      .set('Authorization', `Bearer ${hrToken}`);
    expect(statusRes.status).toBe(200);
    const bulkStatus = (statusRes.body as any[]).find((s) => s.employeeId === empBulkId);
    expect(bulkStatus?.hasCredential).toBe(true);
    expect(bulkStatus?.mustChangePassword).toBe(true);
  });

  it('supports HR admin reset and uniform forgot-password response', async () => {
    const adminResetRes = await request(h.url)
      .post('/auth/credentials/reset')
      .set('Authorization', `Bearer ${hrToken}`)
      .send({ employeeId: empBulkId, mode: 'reset_link' });

    expect(adminResetRes.status).toBe(201);
    expect(adminResetRes.body.resetUrl).toContain('/reset-password#token=');
    const tok = adminResetRes.body.resetUrl.split('#token=')[1] as string;

    const okReset = await request(h.url)
      .post('/auth/reset-password')
      .send({ token: tok, newPassword: 'RecoveredUserPass123!' });
    expect(okReset.status).toBe(201);

    const newLogin = await request(h.url)
      .post('/auth/login')
      .send({ email: empBulkEmail, password: 'RecoveredUserPass123!' });
    expect(newLogin.status).toBe(201);
    expect(newLogin.body.mustChangePassword).toBe(false);

    // Public forgot-password must return identical non-enumerating 201 for existing & missing emails
    const existingForgot = await request(h.url)
      .post('/auth/forgot-password')
      .send({ email: empBulkEmail });
    const missingForgot = await request(h.url)
      .post('/auth/forgot-password')
      .send({ email: 'does-not-exist@nowhere.invalid' });

    expect(existingForgot.status).toBe(201);
    expect(missingForgot.status).toBe(201);
    expect(existingForgot.body).toEqual(missingForgot.body);
  });
});
