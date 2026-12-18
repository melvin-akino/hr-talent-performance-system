import { useState, useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, oidcEnabled } from '../auth';
import type { Employee, EmployeeSummary } from '../types';
import { ErrorNote, Spinner } from '../components/ui';
import { Card, EmptyState, PageHead, Section, Tag, Btn } from '../components/ds';

interface CredentialStatus {
  employeeId: string;
  hasCredential: boolean;
  email: string | null;
  isVerified: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
}

interface ProvisionResult {
  employeeId: string;
  email: string;
  mode: string;
  setupUrl?: string;
  resetUrl?: string;
  temporaryPassword?: string;
  emailSent?: boolean;
}

interface BulkProvisionResponse {
  provisionedCount: number;
  skippedCount: number;
  mode: string;
  results: Array<{
    employeeId: string;
    employeeNo: string;
    name: string;
    email: string | null;
    status: 'provisioned' | 'skipped';
    reason?: string;
    setupUrl?: string;
    temporaryPassword?: string;
    emailSent?: boolean;
  }>;
}

export default function EmployeeDirectory() {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [selectedDept, setSelectedDept] = useState('ALL');
  const [selectedBranch, setSelectedBranch] = useState('ALL');
  const [selectedStatus, setSelectedStatus] = useState('ALL');
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');
  const [credModalEmp, setCredModalEmp] = useState<EmployeeSummary | null>(null);
  const [credAction, setCredAction] = useState<'provision' | 'reset'>('provision');
  const [credMode, setCredMode] = useState<'link' | 'temp_password'>('link');
  const [credEmailOverride, setCredEmailOverride] = useState('');
  const [credResult, setCredResult] = useState<ProvisionResult | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkMode, setBulkMode] = useState<'invite_link' | 'temp_password'>('invite_link');
  const [bulkResult, setBulkResult] = useState<BulkProvisionResponse | null>(null);
  const [copyNotice, setCopyNotice] = useState<string | null>(null);

  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => api<Employee>('/employees/me'),
  });
  const isHrAdmin = !oidcEnabled && (me.data?.roles ?? []).some((r) => ['hr_admin', 'hr_partner'].includes(r));
  const hasGoals = me.data?.features
    ? !!(me.data.features.feature_performance || me.data.features.feature_kpis)
    : true;

  const { data: employees = [], isLoading, error } = useQuery({
    queryKey: ['employees', 'directory'],
    queryFn: () => api<EmployeeSummary[]>('/employees?limit=200'),
  });

  const credStatusesQuery = useQuery({
    queryKey: ['auth', 'credentials', 'status'],
    queryFn: () => api<CredentialStatus[]>('/auth/credentials/status'),
    enabled: isHrAdmin,
  });

  const credMap = useMemo(() => {
    const m = new Map<string, CredentialStatus>();
    (credStatusesQuery.data ?? []).forEach((s) => m.set(s.employeeId, s));
    return m;
  }, [credStatusesQuery.data]);

  const unprovisionedEligibleCount = useMemo(
    () =>
      employees.filter(
        (e) => e.status !== 'separated' && e.workEmail && !credMap.get(e.id)?.hasCredential,
      ).length,
    [employees, credMap],
  );

  const singleCredMutation = useMutation({
    mutationFn: async () => {
      if (!credModalEmp) throw new Error('No employee selected');
      if (credAction === 'provision') {
        return api<ProvisionResult>('/auth/credentials/provision', {
          method: 'POST',
          body: {
            employeeId: credModalEmp.id,
            email: credEmailOverride.trim() || undefined,
            mode: credMode === 'link' ? 'invite_link' : 'temp_password',
          },
        });
      }
      return api<ProvisionResult>('/auth/credentials/reset', {
        method: 'POST',
        body: {
          employeeId: credModalEmp.id,
          mode: credMode === 'link' ? 'reset_link' : 'temp_password',
        },
      });
    },
    onSuccess: (res) => {
      setCredResult(res);
      setCopyNotice(null);
      void qc.invalidateQueries({ queryKey: ['auth', 'credentials', 'status'] });
    },
  });

  const bulkCredMutation = useMutation({
    mutationFn: () =>
      api<BulkProvisionResponse>('/auth/credentials/bulk-provision', {
        method: 'POST',
        body: { mode: bulkMode },
      }),
    onSuccess: (res) => {
      setBulkResult(res);
      void qc.invalidateQueries({ queryKey: ['auth', 'credentials', 'status'] });
    },
  });

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      setCopyNotice(`${label} copied to clipboard.`);
    } catch {
      setCopyNotice('Copy manually from the box above.');
    }
  };

  const downloadBulkCsv = (res: BulkProvisionResponse) => {
    const safeCell = (v: unknown) => {
      const s = String(v ?? '');
      const escaped = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return `"${escaped.replace(/"/g, '""')}"`;
    };
    const header = ['Employee No', 'Name', 'Email', 'Status', 'Credential / Link', 'Note'];
    const lines = [
      header.map(safeCell).join(','),
      ...res.results.map((r) =>
        [
          r.employeeNo,
          r.name,
          r.email ?? '',
          r.status,
          r.setupUrl || r.temporaryPassword || '',
          r.reason || (r.emailSent ? 'Emailed' : 'Manual handoff'),
        ]
          .map(safeCell)
          .join(','),
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `portal-credentials-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const departments = useMemo(() => {
    const set = new Set<string>();
    employees.forEach((e) => {
      if (e.departmentName) set.add(e.departmentName);
    });
    return Array.from(set).sort();
  }, [employees]);

  const branches = useMemo(() => {
    const set = new Set<string>();
    employees.forEach((e) => {
      if (e.branchName) set.add(e.branchName);
    });
    return Array.from(set).sort();
  }, [employees]);

  const filteredEmployees = useMemo(() => {
    return employees.filter((e) => {
      const matchSearch =
        !search ||
        `${e.firstName} ${e.lastName}`.toLowerCase().includes(search.toLowerCase()) ||
        (e.employeeNo && e.employeeNo.toLowerCase().includes(search.toLowerCase())) ||
        (e.workEmail && e.workEmail.toLowerCase().includes(search.toLowerCase())) ||
        (e.positionTitle && e.positionTitle.toLowerCase().includes(search.toLowerCase()));

      const matchDept = selectedDept === 'ALL' || e.departmentName === selectedDept;
      const matchBranch = selectedBranch === 'ALL' || e.branchName === selectedBranch;
      const matchStatus = selectedStatus === 'ALL' || e.status === selectedStatus;

      return matchSearch && matchDept && matchBranch && matchStatus;
    });
  }, [employees, search, selectedDept, selectedBranch, selectedStatus]);

  const activeCount = employees.filter((e) => e.status === 'active').length;
  const probationaryCount = employees.filter((e) => e.status === 'probationary').length;

  if (isLoading) return <Spinner />;
  if (error) return <ErrorNote error={error} />;

  return (
    <Section>
      <PageHead title="Employee Directory & 201 Roster">
        {isHrAdmin && (
          <Btn
            variant="secondary"
            onClick={() => {
              setBulkResult(null);
              bulkCredMutation.reset();
              setBulkOpen(true);
            }}
          >
            Bulk Provision Logins{unprovisionedEligibleCount > 0 ? ` (${unprovisionedEligibleCount})` : ''}
          </Btn>
        )}
        <Btn
          variant={viewMode === 'table' ? 'primary' : 'secondary'}
          onClick={() => setViewMode('table')}
        >
          Table View
        </Btn>
        <Btn
          variant={viewMode === 'cards' ? 'primary' : 'secondary'}
          onClick={() => setViewMode('cards')}
        >
          Card View
        </Btn>
      </PageHead>

      {/* KPI Overview Strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: 'var(--space-3)',
          marginBottom: 'var(--space-4)',
        }}
      >
        <Card>
          <div className="card-kicker">TOTAL ROSTER</div>
          <div style={{ fontSize: '1.75rem', fontWeight: 700, color: 'var(--color-accent)' }}>
            {employees.length}
          </div>
          <div style={{ fontSize: '0.85rem', color: 'var(--color-neutral-600)' }}>
            Registered personnel in tenant
          </div>
        </Card>
        <Card>
          <div className="card-kicker">ACTIVE EMPLOYEES</div>
          <div style={{ fontSize: '1.75rem', fontWeight: 700, color: 'var(--color-success, #16a34a)' }}>
            {activeCount}
          </div>
          <div style={{ fontSize: '0.85rem', color: 'var(--color-neutral-600)' }}>
            Regularized & on active duty
          </div>
        </Card>
        <Card>
          <div className="card-kicker">PROBATIONARY</div>
          <div style={{ fontSize: '1.75rem', fontWeight: 700, color: 'var(--color-warning, #d97706)' }}>
            {probationaryCount}
          </div>
          <div style={{ fontSize: '0.85rem', color: 'var(--color-neutral-600)' }}>
            Under 6-month evaluation
          </div>
        </Card>
        <Card>
          <div className="card-kicker">DEPARTMENTS / BRANCHES</div>
          <div style={{ fontSize: '1.75rem', fontWeight: 700, color: 'var(--color-text)' }}>
            {departments.length} / {branches.length || 1}
          </div>
          <div style={{ fontSize: '0.85rem', color: 'var(--color-neutral-600)' }}>
            Operational functional units
          </div>
        </Card>
      </div>

      {/* Filter & Search Bar */}
      <Card style={{ marginBottom: 'var(--space-4)' }}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: 'var(--space-3)',
            alignItems: 'end',
          }}
        >
          <div>
            <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: 4 }}>
              Search Personnel
            </label>
            <input
              type="search"
              className="form-control"
              placeholder="Name, ID, Email, Role..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ width: '100%' }}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: 4 }}>
              Department
            </label>
            <select
              className="form-control"
              value={selectedDept}
              onChange={(e) => setSelectedDept(e.target.value)}
              style={{ width: '100%' }}
            >
              <option value="ALL">All Departments ({departments.length})</option>
              {departments.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: 4 }}>
              Branch / Regional Hub
            </label>
            <select
              className="form-control"
              value={selectedBranch}
              onChange={(e) => setSelectedBranch(e.target.value)}
              style={{ width: '100%' }}
            >
              <option value="ALL">All Branches ({branches.length})</option>
              {branches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: 4 }}>
              Employment Status
            </label>
            <select
              className="form-control"
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
              style={{ width: '100%' }}
            >
              <option value="ALL">All Statuses</option>
              <option value="active">Active</option>
              <option value="probationary">Probationary</option>
              <option value="separated">Separated</option>
              <option value="suspended">Suspended</option>
            </select>
          </div>
        </div>
      </Card>

      {/* Content Rendering: Table vs Cards */}
      {filteredEmployees.length === 0 ? (
        <EmptyState title="No employees match your search criteria" />
      ) : viewMode === 'table' ? (
        <Card>
          <div style={{ overflowX: 'auto' }}>
            <table className="table" style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ borderBottom: '2px solid var(--color-divider)', textAlign: 'left' }}>
                  <th style={{ padding: '10px 12px' }}>Employee</th>
                  <th style={{ padding: '10px 12px' }}>Role / Position</th>
                  <th style={{ padding: '10px 12px' }}>Department</th>
                  <th style={{ padding: '10px 12px' }}>Branch</th>
                  <th style={{ padding: '10px 12px' }}>Reporting Manager</th>
                  <th style={{ padding: '10px 12px' }}>Hired On</th>
                  <th style={{ padding: '10px 12px' }}>Status</th>
                  {isHrAdmin && <th style={{ padding: '10px 12px' }}>Portal Login</th>}
                  <th style={{ padding: '10px 12px', textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredEmployees.map((emp) => (
                  <tr
                    key={emp.id}
                    style={{ borderBottom: '1px solid var(--color-divider)' }}
                  >
                    <td style={{ padding: '10px 12px' }}>
                      <div style={{ fontWeight: 600, color: 'var(--color-accent)' }}>
                        {emp.firstName} {emp.lastName}
                      </div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--color-neutral-600)' }}>
                        {emp.employeeNo} &bull; {emp.workEmail || 'No email'}
                      </div>
                    </td>
                    <td style={{ padding: '10px 12px' }}>
                      <span style={{ fontWeight: 500 }}>{emp.positionTitle || 'Unassigned'}</span>
                    </td>
                    <td style={{ padding: '10px 12px' }}>
                      <Tag tone="outline">{emp.departmentName || 'General'}</Tag>
                    </td>
                    <td style={{ padding: '10px 12px' }}>
                      <span style={{ fontSize: '0.9rem' }}>{emp.branchName || 'Main / HQ'}</span>
                    </td>
                    <td style={{ padding: '10px 12px' }}>
                      <span style={{ fontSize: '0.9rem', color: 'var(--color-neutral-600)' }}>
                        {emp.supervisorName || '—'}
                      </span>
                    </td>
                    <td style={{ padding: '10px 12px', fontSize: '0.9rem', whiteSpace: 'nowrap' }}>
                      {emp.hiredOn ? new Date(emp.hiredOn).toLocaleDateString('en-PH') : '—'}
                    </td>
                    <td style={{ padding: '10px 12px' }}>
                      <Tag tone={emp.status === 'active' ? 'accent' : 'neutral'}>
                        {emp.status}
                      </Tag>
                    </td>
                    {isHrAdmin && (
                      <td style={{ padding: '10px 12px' }}>
                        {(() => {
                          const cs = credMap.get(emp.id);
                          if (!cs?.hasCredential) return <Tag tone="outline">No Login</Tag>;
                          if (cs.mustChangePassword) return <Tag tone="neutral">Change PW</Tag>;
                          return <Tag tone="accent">Active</Tag>;
                        })()}
                      </td>
                    )}
                    <td style={{ padding: '10px 12px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end' }}>
                        {isHrAdmin && emp.status !== 'separated' && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => {
                              const cs = credMap.get(emp.id);
                              setCredAction(cs?.hasCredential ? 'reset' : 'provision');
                              setCredMode('link');
                              setCredEmailOverride(cs?.email || emp.workEmail || '');
                              setCredResult(null);
                              setCopyNotice(null);
                              singleCredMutation.reset();
                              setCredModalEmp(emp);
                            }}
                          >
                            {credMap.get(emp.id)?.hasCredential ? 'Reset Access' : 'Provision Login'}
                          </button>
                        )}
                        <Link
                          to={`/employees/${emp.id}/history`}
                          className="btn btn-secondary btn-sm"
                          title="View 201 File, Timeline & Vault"
                        >
                          201 File
                        </Link>
                        {hasGoals && (
                          <Link
                            to={`/employees/${emp.id}/goals`}
                            className="btn btn-secondary btn-sm"
                            title="View Goals & Objectives"
                          >
                            Goals
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        /* Cards View */
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(310px, 1fr))',
            gap: 'var(--space-3)',
          }}
        >
          {filteredEmployees.map((emp) => (
            <Card key={emp.id} style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
                  <div>
                    <div style={{ fontSize: '1.1rem', fontWeight: 700 }}>
                      {emp.firstName} {emp.lastName}
                    </div>
                    <div style={{ fontSize: '0.85rem', color: 'var(--color-neutral-600)' }}>
                      {emp.employeeNo}
                    </div>
                  </div>
                  <Tag tone={emp.status === 'active' ? 'accent' : 'neutral'}>
                    {emp.status}
                  </Tag>
                </div>

                <div style={{ fontSize: '0.95rem', fontWeight: 600, color: 'var(--color-accent)', marginBottom: 4 }}>
                  {emp.positionTitle || 'Staff Member'}
                </div>

                <div style={{ fontSize: '0.85rem', marginBottom: 2 }}>
                  <strong>Dept:</strong> {emp.departmentName || 'General'}
                </div>
                <div style={{ fontSize: '0.85rem', marginBottom: 2 }}>
                  <strong>Branch:</strong> {emp.branchName || 'Main / HQ'}
                </div>
                <div style={{ fontSize: '0.85rem', marginBottom: 2 }}>
                  <strong>Manager:</strong> {emp.supervisorName || 'Executive Board'}
                </div>
                <div style={{ fontSize: '0.85rem', color: 'var(--color-neutral-600)', marginBottom: 8 }}>
                  <strong>Email:</strong> {emp.workEmail || '—'}
                </div>
              </div>

              <div
                style={{
                  display: 'flex',
                  gap: 'var(--space-2)',
                  marginTop: 'var(--space-3)',
                  paddingTop: 'var(--space-2)',
                  borderTop: '1px solid var(--color-divider)',
                }}
              >
                <Link
                  to={`/employees/${emp.id}/history`}
                  className="btn btn-secondary btn-sm"
                  style={{ flex: 1, textAlign: 'center' }}
                >
                  201 File & History
                </Link>
                {hasGoals && (
                  <Link
                    to={`/employees/${emp.id}/goals`}
                    className="btn btn-secondary btn-sm"
                    style={{ flex: 1, textAlign: 'center' }}
                  >
                    KPIs & Goals
                  </Link>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Single Employee Provision / Reset Login Modal */}
      {credModalEmp && (
        <div style={{
          position: 'fixed',
          inset: 0,
          backgroundColor: 'rgba(0,0,0,0.6)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 16,
          zIndex: 1000,
        }}>
          <div style={{
            backgroundColor: 'var(--color-surface)',
            border: '1px solid var(--color-border)',
            borderRadius: 12,
            padding: 24,
            width: '100%',
            maxWidth: 500,
          }}>
            <h3 style={{ margin: '0 0 6px 0', fontSize: '18px' }}>
              {credAction === 'provision' ? 'Provision Portal Login' : 'Reset Portal Access'}
            </h3>
            <p style={{ margin: '0 0 16px 0', fontSize: '14px', color: 'var(--color-muted)' }}>
              {credModalEmp.firstName} {credModalEmp.lastName} ({credModalEmp.employeeNo})
            </p>

            {credResult ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="hr-note" style={{ borderColor: 'var(--color-accent)' }}>
                  Credential prepared for <strong>{credResult.email}</strong>.
                  {credResult.emailSent
                    ? ' Notification email sent.'
                    : ' Email relay is offline — share the secure detail below manually.'}
                </div>
                {(credResult.setupUrl || credResult.resetUrl) && (
                  <div>
                    <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: 4 }}>
                      One-Time Setup / Reset Link
                    </label>
                    <input
                      readOnly
                      className="input"
                      value={credResult.setupUrl || credResult.resetUrl || ''}
                      onFocus={(e) => e.target.select()}
                    />
                    <div style={{ marginTop: 8 }}>
                      <Btn
                        variant="secondary"
                        onClick={() => void copyText(credResult.setupUrl || credResult.resetUrl || '', 'Link')}
                      >
                        Copy Link
                      </Btn>
                    </div>
                  </div>
                )}
                {credResult.temporaryPassword && (
                  <div>
                    <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: 4 }}>
                      Temporary Password (must be changed at first login)
                    </label>
                    <input
                      readOnly
                      className="input"
                      value={credResult.temporaryPassword}
                      onFocus={(e) => e.target.select()}
                    />
                    <div style={{ marginTop: 8 }}>
                      <Btn
                        variant="secondary"
                        onClick={() => void copyText(credResult.temporaryPassword || '', 'Temporary password')}
                      >
                        Copy Temporary Password
                      </Btn>
                    </div>
                  </div>
                )}
                {copyNotice && (
                  <div style={{ fontSize: '0.85rem', color: 'var(--color-accent)' }}>{copyNotice}</div>
                )}
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                  <Btn variant="primary" onClick={() => setCredModalEmp(null)}>Done</Btn>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {credAction === 'provision' && (
                  <div>
                    <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: 4 }}>
                      Login Email
                    </label>
                    <input
                      type="email"
                      className="input"
                      placeholder="name@company.com"
                      value={credEmailOverride}
                      onChange={(e) => setCredEmailOverride(e.target.value)}
                    />
                  </div>
                )}
                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: 4 }}>
                    Delivery Method
                  </label>
                  <select
                    className="input"
                    value={credMode}
                    onChange={(e) => setCredMode(e.target.value as 'link' | 'temp_password')}
                  >
                    <option value="link">One-Time Setup / Reset Link (Recommended)</option>
                    <option value="temp_password">Temporary Password (Force change at first login)</option>
                  </select>
                </div>

                <ErrorNote error={singleCredMutation.error} />

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                  <Btn variant="ghost" onClick={() => setCredModalEmp(null)}>Cancel</Btn>
                  <Btn
                    variant="primary"
                    disabled={singleCredMutation.isPending || (credAction === 'provision' && !credEmailOverride.trim())}
                    onClick={() => singleCredMutation.mutate()}
                  >
                    {singleCredMutation.isPending
                      ? 'Generating...'
                      : credAction === 'provision'
                      ? 'Provision Login'
                      : 'Generate Reset'}
                  </Btn>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Bulk Provision Modal */}
      {bulkOpen && (
        <div style={{
          position: 'fixed',
          inset: 0,
          backgroundColor: 'rgba(0,0,0,0.6)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 16,
          zIndex: 1000,
        }}>
          <div style={{
            backgroundColor: 'var(--color-surface)',
            border: '1px solid var(--color-border)',
            borderRadius: 12,
            padding: 24,
            width: '100%',
            maxWidth: 640,
            maxHeight: '85vh',
            overflowY: 'auto',
          }}>
            <h3 style={{ margin: '0 0 6px 0', fontSize: '18px' }}>Bulk Provision Portal Logins</h3>
            <p style={{ margin: '0 0 16px 0', fontSize: '14px', color: 'var(--color-muted)' }}>
              Creates active portal accounts for up to 200 non-separated employees who have a valid work email and no existing login.
            </p>

            {bulkResult ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="hr-note" style={{ borderColor: 'var(--color-accent)' }}>
                  Provisioned: <strong>{bulkResult.provisionedCount}</strong> • Skipped:{' '}
                  <strong>{bulkResult.skippedCount}</strong>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Btn variant="secondary" onClick={() => downloadBulkCsv(bulkResult)}>
                    Download Credentials CSV
                  </Btn>
                  <Btn variant="primary" onClick={() => setBulkOpen(false)}>Close</Btn>
                </div>
                <div style={{ overflowX: 'auto', maxHeight: 320, border: '1px solid var(--color-border)', borderRadius: 6 }}>
                  <table className="table" style={{ fontSize: '0.85rem' }}>
                    <thead>
                      <tr>
                        <th>Employee</th>
                        <th>Email</th>
                        <th>Outcome</th>
                        <th>Note / Token</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bulkResult.results.map((r) => (
                        <tr key={r.employeeId}>
                          <td>{r.name} ({r.employeeNo})</td>
                          <td>{r.email || '—'}</td>
                          <td><Tag tone={r.status === 'provisioned' ? 'accent' : 'outline'}>{r.status}</Tag></td>
                          <td style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {r.setupUrl || r.temporaryPassword || r.reason || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ fontSize: '14.5px' }}>
                  Eligible staff ready to provision: <strong>{unprovisionedEligibleCount}</strong>
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: 4 }}>
                    Onboarding Mode
                  </label>
                  <select
                    className="input"
                    value={bulkMode}
                    onChange={(e) => setBulkMode(e.target.value as 'invite_link' | 'temp_password')}
                  >
                    <option value="invite_link">One-Time Activation Links (72h expiry)</option>
                    <option value="temp_password">Temporary Passwords (Force change on first login)</option>
                  </select>
                </div>
                <ErrorNote error={bulkCredMutation.error} />
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                  <Btn variant="ghost" onClick={() => setBulkOpen(false)}>Cancel</Btn>
                  <Btn
                    variant="primary"
                    disabled={bulkCredMutation.isPending || unprovisionedEligibleCount === 0}
                    onClick={() => bulkCredMutation.mutate()}
                  >
                    {bulkCredMutation.isPending ? 'Provisioning...' : `Provision ${unprovisionedEligibleCount} Account(s)`}
                  </Btn>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </Section>
  );
}
