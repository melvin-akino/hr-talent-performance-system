import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { startHarness, type Harness } from './support/http-harness';
import { hashPassword } from '../src/common/crypto';

describe('Security Hardening & Access Control Regression Suite', () => {
  let h: Harness;
  let superadminToken: string;
  let orgId: string;

  let hrAdminId: string;
  let hrAdminToken: string;
  let hrCheckerId: string;
  let hrCheckerToken: string;
  let managerId: string;
  let managerToken: string;
  let empAId: string;
  let empAToken: string;
  let empANo = 'EMP-A001';
  let empBId: string;
  let empBToken: string;

  const superEmail = `sec-super-${randomUUID().slice(0, 6)}@summitlogic.io`;
  const superPass = 'SuperSecret999!';
  const orgCode = `SEC${Math.floor(100 + Math.random() * 900)}`;

  const hrEmail = `sec-hr-${randomUUID().slice(0, 6)}@sec-test.ph`;
  const hrCheckerEmail = `sec-hrc-${randomUUID().slice(0, 6)}@sec-test.ph`;
  const mgrEmail = `sec-mgr-${randomUUID().slice(0, 6)}@sec-test.ph`;
  const empAEmail = `sec-empa-${randomUUID().slice(0, 6)}@sec-test.ph`;
  const empBEmail = `sec-empb-${randomUUID().slice(0, 6)}@sec-test.ph`;
  const defaultPass = 'StrongUserPass123!';

  async function seedUser(
    employeeNo: string,
    firstName: string,
    lastName: string,
    email: string,
    roleCode: 'hr_admin' | 'manager' | 'employee',
  ): Promise<{ id: string; token: string }> {
    const pwHash = await hashPassword(defaultPass);
    const empRes = await h.admin.query<{ id: string }>(
      `INSERT INTO employee (org_id, employee_no, first_name, last_name, work_email, hired_on, status)
       VALUES ($1, $2, $3, $4, $5, CURRENT_DATE, 'active')
       RETURNING id`,
      [orgId, employeeNo, firstName, lastName, email],
    );
    const id = empRes.rows[0]!.id;
    await h.admin.query(
      `INSERT INTO app.user_credential (employee_id, org_id, email, password_hash, is_verified, must_change_password)
       VALUES ($1, $2, $3, $4, TRUE, FALSE)`,
      [id, orgId, email, pwHash],
    );
    await h.admin.query(
      `INSERT INTO role_assignment (org_id, employee_id, role_id, effective_from)
       SELECT $1, $2, id, CURRENT_DATE FROM app_role WHERE org_id = $1 AND code = $3`,
      [orgId, id, roleCode],
    );
    const loginRes = await request(h.url)
      .post('/auth/login')
      .send({ email, password: defaultPass });
    expect(loginRes.status).toBe(201);
    return { id, token: loginRes.body.token };
  }

  beforeAll(async () => {
    h = await startHarness();

    await h.admin.query(
      `INSERT INTO app.platform_superadmin (email, password_hash, full_name, is_active)
       VALUES ($1, $2, 'Security Test Superadmin', TRUE)`,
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
        companyName: 'Security Regression Corp',
        code: orgCode,
        adminEmail: hrEmail,
        adminPassword: defaultPass,
        adminFirstName: 'Alice',
        adminLastName: 'Admin',
        planTier: 'enterprise',
        maxEmployees: 100,
        features: {
          feature_core_hr: true,
          feature_performance: true,
          feature_leave_management: true,
          feature_time_attendance: true,
          feature_ph_payroll: true,
          feature_bank_disbursement: true,
          feature_bir_statutory_gen: true,
        },
      });
    expect(tenantRes.status).toBe(201);
    orgId = tenantRes.body.tenant.id;

    const hrLogin = await request(h.url)
      .post('/auth/login')
      .send({ email: hrEmail, password: defaultPass });
    expect(hrLogin.status).toBe(201);
    hrAdminToken = hrLogin.body.token;
    hrAdminId = hrLogin.body.employee.id;

    const checker = await seedUser('EMP-HRC1', 'Clara', 'Checker', hrCheckerEmail, 'hr_admin');
    hrCheckerId = checker.id;
    hrCheckerToken = checker.token;

    const mgr = await seedUser('EMP-MGR1', 'Mark', 'Manager', mgrEmail, 'manager');
    managerId = mgr.id;
    managerToken = mgr.token;

    const empA = await seedUser(empANo, 'Alice', '=CMD()', empAEmail, 'employee');
    empAId = empA.id;
    empAToken = empA.token;

    const empB = await seedUser('EMP-B001', 'Bob', 'EmployeeB', empBEmail, 'employee');
    empBId = empB.id;
    empBToken = empB.token;

    // Reporting line: mgr supervises empA (required for FeatureGuard/manager scoping checks)
    await h.admin.query(
      `INSERT INTO reporting_line (org_id, employee_id, supervisor_employee_id, effective_from)
       VALUES ($1, $2, $3, CURRENT_DATE)`,
      [orgId, empAId, managerId],
    );
  }, 120_000);

  afterAll(async () => {
    await h?.stop();
  });

  it('blocks plain employee from Admin settings, Payroll, and executive/statutory Reports (C-2, C-3, H-8)', async () => {
    const adminPut = await request(h.url)
      .put('/admin/settings')
      .set('Authorization', `Bearer ${empAToken}`)
      .send({ enforce_payroll_maker_checker: false });
    expect(adminPut.status).toBe(403);

    for (const [method, path, body] of [
      ['get', '/payroll/runs', undefined],
      ['post', '/payroll/runs/compute', { title: 'Evil Run', periodStart: '2026-10-01', periodEnd: '2026-10-15', payoutDate: '2026-10-15' }],
      ['get', '/payroll/compensation', undefined],
      ['get', `/payroll/compensation/${empBId}`, undefined],
      ['get', '/reports/statutory-summary', undefined],
      ['get', '/reports/payroll-register', undefined],
    ] as const) {
      const req = (request(h.url) as any)[method](path).set('Authorization', `Bearer ${empAToken}`);
      const res = body ? await req.send(body) : await req;
      expect(res.status).toBe(403);
    }
  });

  it('blocks 201 vault & merit IDOR and masks monthlyRate on colleague summary list (C-4, H-8)', async () => {
    // Seed confidential salary rate for empB
    await h.admin.query(
      `INSERT INTO employee_compensation (org_id, employee_id, monthly_rate, pay_type, pay_frequency, bank_name, bank_account_no, bank_account_name)
       VALUES ($1, $2, 75000, 'monthly', 'semi_monthly', 'BPI', '9999888877', '+EVIL()')
       ON CONFLICT (employee_id) DO UPDATE SET monthly_rate = 75000`,
      [orgId, empBId],
    );

    const listEmpRes = await request(h.url)
      .get('/employees')
      .set('Authorization', `Bearer ${empAToken}`);
    expect(listEmpRes.status).toBe(200);
    const empBEntry = (listEmpRes.body as any[]).find((e) => e.id === empBId);
    expect(empBEntry?.monthlyRate ?? null).toBeNull();

    // HR creates a 201 doc for empB
    const docRes = await request(h.url)
      .post(`/employees/${empBId}/documents`)
      .set('Authorization', `Bearer ${hrAdminToken}`)
      .send({
        docType: 'contract',
        title: 'Employment Contract',
        fileUrl: 'https://files.example.com/contract.pdf',
        fileName: 'contract.pdf',
      });
    expect(docRes.status).toBe(201);
    const docId = docRes.body.id;

    // empA cannot read, upload, delete empB docs or issue merits
    const getColleagueDocs = await request(h.url)
      .get(`/employees/${empBId}/documents`)
      .set('Authorization', `Bearer ${empAToken}`);
    expect(getColleagueDocs.status).toBe(403);

    const postColleagueDoc = await request(h.url)
      .post(`/employees/${empBId}/documents`)
      .set('Authorization', `Bearer ${empAToken}`)
      .send({
        docType: 'contract',
        title: 'Forged',
        fileUrl: 'https://files.example.com/forged.pdf',
        fileName: 'evil.pdf',
      });
    expect(postColleagueDoc.status).toBe(403);

    const delColleagueDoc = await request(h.url)
      .delete(`/employees/${empBId}/documents/${docId}`)
      .set('Authorization', `Bearer ${empAToken}`);
    expect(delColleagueDoc.status).toBe(403);

    const postMerit = await request(h.url)
      .post(`/employees/${empBId}/merits`)
      .set('Authorization', `Bearer ${empAToken}`)
      .send({
        awardTitle: 'Fake Award',
        awardType: 'commendation',
        issuer: 'Self',
        awardedOn: '2026-10-01',
        description: 'None',
      });
    expect(postMerit.status).toBe(403);

    // URL scheme validation even for HR
    const badUrlRes = await request(h.url)
      .post(`/employees/${empBId}/documents`)
      .set('Authorization', `Bearer ${hrAdminToken}`)
      .send({
        docType: 'contract',
        title: 'Bad URL',
        fileUrl: 'javascript:alert(1)',
        fileName: 'bad.pdf',
      });
    expect(badUrlRes.status).toBe(400);
  });

  it('blocks non-HR self-approval on leaves, expenses, and ESS profile requests (C-5, C-6, H-9)', async () => {
    // 1. Leave self-approval blocked
    const ltRes = await h.admin.query<{ id: string }>(
      `INSERT INTO leave_type (org_id, code, name, is_paid, default_days_per_year)
       VALUES ($1, 'VL-SEC', 'Vacation Leave Sec', TRUE, 15)
       RETURNING id`,
      [orgId],
    );
    const leaveTypeId = ltRes.rows[0]!.id;
    await request(h.url)
      .post('/leaves/allocate')
      .set('Authorization', `Bearer ${hrAdminToken}`)
      .send({ employeeId: empAId, leaveTypeId, year: 2026, allocatedDays: 10 });

    const leaveReq = await request(h.url)
      .post('/leaves/requests')
      .set('Authorization', `Bearer ${empAToken}`)
      .send({
        leaveTypeId,
        startDate: '2026-11-10',
        endDate: '2026-11-10',
        totalDays: 1,
        reason: 'Personal leave',
      });
    expect(leaveReq.status).toBe(201);

    const selfApproveLeave = await request(h.url)
      .post(`/leaves/requests/${leaveReq.body.id}/approve`)
      .set('Authorization', `Bearer ${empAToken}`);
    expect(selfApproveLeave.status).toBe(403);

    // Supervisor approves empA leave -> atomic balance deduction works via 037 helper
    const mgrApproveLeave = await request(h.url)
      .post(`/leaves/requests/${leaveReq.body.id}/approve`)
      .set('Authorization', `Bearer ${managerToken}`);
    expect(mgrApproveLeave.status).toBe(201);

    // 2. Expense self-approval blocked
    const expRes = await request(h.url)
      .post('/operations/expenses')
      .set('Authorization', `Bearer ${empAToken}`)
      .send({ claimDate: '2026-10-10', category: 'travel', amount: 350, description: 'Client ride' });
    expect(expRes.status).toBe(201);

    const selfApproveExp = await request(h.url)
      .post(`/operations/expenses/${expRes.body.id}/approve`)
      .set('Authorization', `Bearer ${empAToken}`);
    expect([403, 404]).toContain(selfApproveExp.status);

    // 3. Profile change request self-approval blocked
    const profReq = await request(h.url)
      .post('/ess/profile-requests')
      .set('Authorization', `Bearer ${empAToken}`)
      .send({
        requestType: 'contact_info',
        requestedChanges: { personalEmail: 'changed@example.com' },
        reason: 'Updated personal contact',
      });
    expect(profReq.status).toBe(201);

    const selfApproveProf = await request(h.url)
      .post(`/ess/profile-requests/${profReq.body.id}/approve`)
      .set('Authorization', `Bearer ${empAToken}`);
    expect(selfApproveProf.status).toBe(403);
  });

  it('requires paired kiosk token and rejects unauthenticated punch / unauthorized enrollment (H-1)', async () => {
    const unpairedRes = await request(h.url)
      .post('/attendance/kiosk/punch')
      .send({ employeeNumber: empANo, pin: '4321', punchType: 'clock_in' });
    expect(unpairedRes.status).toBe(401);

    const selfEnroll = await request(h.url)
      .post('/attendance/enroll-pin')
      .set('Authorization', `Bearer ${empAToken}`)
      .send({ employeeId: empBId, pin: '999999' });
    expect(selfEnroll.status).toBe(403);

    const hrEnroll = await request(h.url)
      .post('/attendance/enroll-pin')
      .set('Authorization', `Bearer ${hrAdminToken}`)
      .send({ employeeId: empAId, pin: '654321' });
    expect(hrEnroll.status).toBe(201);

    const tokenRes = await request(h.url)
      .post('/attendance/kiosk/token')
      .set('Authorization', `Bearer ${hrAdminToken}`)
      .send({});
    expect(tokenRes.status).toBe(201);
    const kioskToken = tokenRes.body.token;

    const badPin = await request(h.url)
      .post('/attendance/kiosk/punch')
      .set('X-Kiosk-Token', kioskToken)
      .send({ employeeNumber: empANo, pin: '000000', punchType: 'clock_in' });
    expect(badPin.status).toBe(401);

    const goodPunch = await request(h.url)
      .post('/attendance/kiosk/punch')
      .set('X-Kiosk-Token', kioskToken)
      .send({ employeeNumber: empANo, pin: '654321', punchType: 'clock_in' });
    expect(goodPunch.status).toBe(201);
  });

  it('validates upload magic bytes, prevents XSS headers, and isolates per-user policy acknowledgements (H-9)', async () => {
    // Reject spoofed HTML masquerading as PDF
    const fakePdfB64 = Buffer.from('<html><script>alert(1)</script></html>', 'utf8').toString('base64');
    const badUpload = await request(h.url)
      .post('/ess/documents')
      .set('Authorization', `Bearer ${hrAdminToken}`)
      .send({
        docType: 'policy',
        title: 'Spoofed HTML',
        fileName: 'policy.pdf',
        mimeType: 'application/pdf',
        fileDataBase64: `data:application/pdf;base64,${fakePdfB64}`,
        requiresAck: true,
      });
    expect(badUpload.status).toBe(400);

    // Accept genuine PDF header & serve with X-Content-Type-Options: nosniff
    const validPdfB64 = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'utf8').toString('base64');
    const goodUpload = await request(h.url)
      .post('/ess/documents')
      .set('Authorization', `Bearer ${hrAdminToken}`)
      .send({
        docType: 'policy',
        title: 'Handbook 2026',
        fileName: '../handbook<script>.pdf',
        mimeType: 'application/pdf',
        fileDataBase64: `data:application/pdf;base64,${validPdfB64}`,
        requiresAck: true,
      });
    expect(goodUpload.status).toBe(201);
    const docId = goodUpload.body.id;

    const dlRes = await request(h.url)
      .get(`/ess/documents/${docId}/download`)
      .set('Authorization', `Bearer ${empAToken}`);
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers['x-content-type-options']).toBe('nosniff');

    // empA acknowledges -> only empA shows acknowledgedAt, empB still pending
    const ackRes = await request(h.url)
      .post(`/ess/documents/${docId}/acknowledge`)
      .set('Authorization', `Bearer ${empAToken}`)
      .send({});
    expect(ackRes.status).toBe(201);

    const empADocs = await request(h.url)
      .get('/ess/documents')
      .set('Authorization', `Bearer ${empAToken}`);
    const empBDocs = await request(h.url)
      .get('/ess/documents')
      .set('Authorization', `Bearer ${empBToken}`);
    const foundA = (empADocs.body as any[]).find((d) => d.id === docId);
    const foundB = (empBDocs.body as any[]).find((d) => d.id === docId);
    expect(foundA?.acknowledgedAt).toBeTruthy();
    expect(foundB?.acknowledgedAt ?? null).toBeNull();
  });

  it('escapes spreadsheet CSV formula payloads in bank disbursement exports (H-9)', async () => {
    await h.admin.query(
      `INSERT INTO employee_compensation (org_id, employee_id, monthly_rate, pay_type, pay_frequency, bank_name, bank_account_no, bank_account_name)
       VALUES ($1, $2, 30000, 'monthly', 'semi_monthly', 'BPI', '1234567890', '=HYPERLINK("https://evil.test")')
       ON CONFLICT (employee_id) DO UPDATE SET monthly_rate = 30000, bank_account_name = '=HYPERLINK("https://evil.test")'`,
      [orgId, empAId],
    );

    const compRes = await request(h.url)
      .post('/payroll/runs/compute')
      .set('Authorization', `Bearer ${hrAdminToken}`)
      .send({
        code: `CSV-${Date.now()}`,
        title: 'CSV Safety Check Run',
        periodStart: '2026-10-16',
        periodEnd: '2026-10-31',
        payoutDate: '2026-10-31',
        runType: 'quindena_2',
      });
    expect(compRes.status).toBe(201);

    const approveRes = await request(h.url)
      .post(`/payroll/runs/${compRes.body.id}/approve`)
      .set('Authorization', `Bearer ${hrCheckerToken}`);
    expect(approveRes.status).toBe(201);

    const csvRes = await request(h.url)
      .get(`/payroll/runs/${compRes.body.id}/disbursement/bpi`)
      .set('Authorization', `Bearer ${hrAdminToken}`);
    expect(csvRes.status).toBe(200);
    // Employee name ('=CMD(), Alice') must be neutralized with leading single quote
    expect(csvRes.text).toContain("'=CMD(), Alice");
  });

  it('supports authenticated password change via POST /auth/change-password and locks out separated users (H-3)', async () => {
    const newPass = 'BrandNewPass2026!';

    const wrongCur = await request(h.url)
      .post('/auth/change-password')
      .set('Authorization', `Bearer ${empBToken}`)
      .send({ currentPassword: 'WrongPassword123', newPassword: newPass });
    expect(wrongCur.status).toBe(401);

    const shortPw = await request(h.url)
      .post('/auth/change-password')
      .set('Authorization', `Bearer ${empBToken}`)
      .send({ currentPassword: defaultPass, newPassword: 'short' });
    expect(shortPw.status).toBe(400);

    const okChange = await request(h.url)
      .post('/auth/change-password')
      .set('Authorization', `Bearer ${empBToken}`)
      .send({ currentPassword: defaultPass, newPassword: newPass });
    expect(okChange.status).toBe(201);

    const oldLogin = await request(h.url)
      .post('/auth/login')
      .send({ email: empBEmail, password: defaultPass });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(h.url)
      .post('/auth/login')
      .send({ email: empBEmail, password: newPass });
    expect(newLogin.status).toBe(201);

    // Separate empB and confirm login is rejected immediately (trigger in 037 + lookup_user_for_auth)
    await h.admin.query(
      `UPDATE employee SET status = 'separated', separated_on = CURRENT_DATE WHERE id = $1`,
      [empBId],
    );
    const separatedLogin = await request(h.url)
      .post('/auth/login')
      .send({ email: empBEmail, password: newPass });
    expect(separatedLogin.status).toBe(401);
  });
});
