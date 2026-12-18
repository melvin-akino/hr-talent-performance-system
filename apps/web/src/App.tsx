import { ThemeToggle } from './components/ds';
import { lazy, Suspense, useEffect, useState, type ReactElement } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { HOME_PATH } from './routes';
import { useQuery } from '@tanstack/react-query';
import { api, completeSigninIfCallback, currentUser, oidcEnabled, signInAndReturnHere, logout } from './auth';
import { PeriodProvider, usePeriod } from './PeriodContext';
import type { Employee } from './types';
import { ErrorNote, Spinner } from './components/ui';
import { ScrollToTop } from './components/ScrollToTop';
import { Sidebar } from './components/Sidebar';
import { HelpButton, HelpDrawer } from './components/HelpDrawer';

import Login from './pages/auth/Login';
import SuperadminLogin from './pages/superadmin/SuperadminLogin';
import MyGoals from './pages/MyGoals';

const SuperadminDashboard = lazy(() => import('./pages/superadmin/SuperadminDashboard'));
const PayrollDashboard = lazy(() => import('./pages/payroll/PayrollDashboard'));
const ExecutiveDashboard = lazy(() => import('./pages/ExecutiveDashboard'));
const EmployeeDirectory = lazy(() => import('./pages/EmployeeDirectory'));
const EssPortal = lazy(() => import('./pages/EssPortal'));
const OffboardingDashboard = lazy(() => import('./pages/OffboardingDashboard'));
const OperationsHub = lazy(() => import('./pages/OperationsHub'));
const RecruitmentAndAudit = lazy(() => import('./pages/RecruitmentAndAudit'));

const GoalDetail = lazy(() => import('./pages/GoalDetail'));
const NewGoal = lazy(() => import('./pages/NewGoal'));
const Team = lazy(() => import('./pages/Team'));
const HrConsole = lazy(() => import('./pages/HrConsole'));
const KpiLibrary = lazy(() => import('./pages/KpiLibrary'));
const Metrics = lazy(() => import('./pages/Metrics'));
const Evaluations = lazy(() => import('./pages/Evaluations'));
const EmployeeHistory = lazy(() => import('./pages/EmployeeHistory'));
const EmployeeGoals = lazy(() => import('./pages/EmployeeGoals'));
const Monitoring = lazy(() => import('./pages/Monitoring'));
const UnitDashboard = lazy(() => import('./pages/UnitDashboard'));
const Pips = lazy(() => import('./pages/Pips'));
const Reviews = lazy(() => import('./pages/Reviews'));
const ReviewForm = lazy(() => import('./pages/ReviewForm'));
const ReviewAdmin = lazy(() => import('./pages/ReviewAdmin'));
const Competencies = lazy(() => import('./pages/Competencies'));
const Setup = lazy(() => import('./pages/Setup'));
const Feedback = lazy(() => import('./pages/Feedback'));
const Notifications = lazy(() => import('./pages/Notifications'));
const Development = lazy(() => import('./pages/Development'));
const HelpCenter = lazy(() => import('./pages/HelpCenter'));
const Analytics = lazy(() => import('./pages/Analytics'));
const Reports = lazy(() => import('./pages/Reports'));
const Requests = lazy(() => import('./pages/Requests'));
const AttendanceDashboard = lazy(() => import('./pages/attendance/AttendanceDashboard'));
const KioskTerminal = lazy(() => import('./pages/attendance/KioskTerminal'));
const LeavesDashboard = lazy(() => import('./pages/leaves/LeavesDashboard'));
const MyPayslips = lazy(() => import('./pages/payroll/MyPayslips'));
const ForgotPassword = lazy(() => import('./pages/auth/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/auth/ResetPassword'));
const ForcePasswordChange = lazy(() => import('./pages/auth/ForcePasswordChange'));

export default function App() {
  const location = useLocation();
  if (location.pathname === '/kiosk') {
    return (
      <Suspense fallback={<Spinner />}>
        <KioskTerminal />
      </Suspense>
    );
  }

  const isAuthRoute =
    location.pathname === '/login' ||
    location.pathname === '/forgot-password' ||
    location.pathname === '/reset-password' ||
    location.pathname === '/superadmin/login' ||
    location.pathname.startsWith('/superadmin');

  if (isAuthRoute) {
    return (
      <Suspense fallback={<Spinner />}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/superadmin/login" element={<SuperadminLogin />} />
          <Route path="/superadmin" element={<SuperadminDashboard />} />
          <Route path="*" element={<Navigate to="/superadmin/login" replace />} />
        </Routes>
      </Suspense>
    );
  }

  return (
    <PeriodProvider>
      <TenantApp />
    </PeriodProvider>
  );
}

function TenantApp() {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await completeSigninIfCallback();
        const user = await currentUser();
        if (!user) {
          signInAndReturnHere();
          return;
        }
        if (!cancelled) setReady(true);
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) return <div className="p-6"><ErrorNote error={new Error(error)} /></div>;
  if (!ready) return <Spinner label="Signing in…" />;

  return <Shell />;
}

/**
 * Resolves the router's state after the OIDC callback.
 */
function CallbackRedirect() {
  const target = window.location.pathname + window.location.search;
  return <Navigate to={target.startsWith('/callback') ? '/' : target} replace />;
}

function RequireRouteAccess({
  me,
  rolesAllowed,
  allowSupervisor,
  isManager,
  feature,
  menuRoute,
  children,
}: {
  me?: Employee;
  rolesAllowed?: string[];
  allowSupervisor?: boolean;
  isManager?: boolean;
  feature?: keyof NonNullable<Employee['features']>;
  menuRoute?: string;
  children: ReactElement;
}) {
  if (!me) return <Spinner />;
  const f = me.features;
  if (feature && f && f[feature] === false) {
    return <Navigate to={HOME_PATH} replace />;
  }
  if (menuRoute && f?.hidden_menu_items?.includes(menuRoute)) {
    return <Navigate to={HOME_PATH} replace />;
  }
  if (rolesAllowed && rolesAllowed.length > 0) {
    const userRoles = me.roles ?? [];
    const ok = rolesAllowed.some((r) => userRoles.includes(r)) || Boolean(allowSupervisor && isManager);
    if (!ok) {
      return <Navigate to={HOME_PATH} replace />;
    }
  }
  return children;
}

function HomePage({
  me,
  isLoading,
  isManager,
}: {
  me?: Employee;
  isLoading: boolean;
  isManager: boolean;
}) {
  if (isLoading) return <Spinner />;
  const f = me?.features;
  const hasGoals = f ? !!(f.feature_performance || f.feature_kpis) : true;
  if (hasGoals) return <MyGoals />;

  const roles = me?.roles ?? [];
  const isHr = roles.includes('hr_admin') || roles.includes('hr_partner');
  if (f?.feature_time_attendance) return <Navigate to="/attendance" replace />;
  if (f?.feature_leave_management) return <Navigate to="/leaves" replace />;
  if (f?.feature_ph_payroll) {
    return <Navigate to={isHr || isManager ? '/executive-dashboard' : '/my-payslips'} replace />;
  }
  if (isHr) return <Navigate to="/employees" replace />;
  if (isManager) return <Navigate to="/team" replace />;
  return <Navigate to="/notifications" replace />;
}

function Shell() {
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<Employee>('/employees/me') });
  const { period, periods, setPeriodId } = usePeriod();
  const [helpOpen, setHelpOpen] = useState(false);

  const reports = useQuery({
    queryKey: ['reports'],
    queryFn: () => api<Employee[]>('/employees/me/reports'),
  });
  const isManager = (reports.data?.length ?? 0) > 0;
  const features = me.data?.features;
  const hasGoals = features ? !!(features.feature_performance || features.feature_kpis) : true;

  if (!oidcEnabled && me.data?.mustChangePassword) {
    return (
      <Suspense fallback={<Spinner />}>
        <ForcePasswordChange email={me.data.workEmail} />
      </Suspense>
    );
  }

  return (
    <div className="hr-app">
      <Sidebar
        roles={me.data?.roles ?? []}
        hasReports={isManager}
        features={features}
        orgName={me.data?.organization?.name}
      />

      <main className="hr-main">
        <div className="hr-topbar no-print">
          <div className="hr-topbar-right">
            {hasGoals && periods.length > 0 && (
              <select
                className="input"
                style={{ width: 'auto' }}
                value={period?.id ?? ''}
                onChange={(e) => setPeriodId(e.target.value)}
                aria-label="Goal period"
              >
                {periods.map((p) => (
                  <option key={p.id} value={p.id}>{p.name} ({p.state})</option>
                ))}
              </select>
            )}
            <ThemeToggle />
            <HelpButton onClick={() => setHelpOpen(true)} />
            <span style={{ fontSize: 15 }}>
              {me.data ? `${me.data.firstName} ${me.data.lastName}` : '…'}
            </span>
            <button
              className="btn btn-ghost"
              onClick={() => void logout()}
            >
              Sign out
            </button>
          </div>
        </div>

        <ScrollToTop />
        <Suspense fallback={<Spinner />}>
          <Routes>
          <Route path="/callback" element={<CallbackRedirect />} />
          <Route
            path={HOME_PATH}
            element={<HomePage me={me.data} isLoading={me.isLoading} isManager={isManager} />}
          />
          <Route path="/" element={<Navigate to={HOME_PATH} replace />} />
          <Route path="/my-payslips" element={<MyPayslips />} />
          <Route
            path="/payroll"
            element={
              <RequireRouteAccess me={me.data} rolesAllowed={['hr_admin', 'hr_partner']} feature="feature_ph_payroll" menuRoute="/payroll">
                <PayrollDashboard />
              </RequireRouteAccess>
            }
          />
          <Route
            path="/attendance"
            element={
              <RequireRouteAccess me={me.data} feature="feature_time_attendance" menuRoute="/attendance">
                <AttendanceDashboard />
              </RequireRouteAccess>
            }
          />
          <Route path="/kiosk" element={<KioskTerminal />} />
          <Route
            path="/leaves"
            element={
              <RequireRouteAccess me={me.data} feature="feature_leave_management" menuRoute="/leaves">
                <LeavesDashboard />
              </RequireRouteAccess>
            }
          />
          <Route path="/goals/new" element={<NewGoal />} />
          <Route path="/goals/:id" element={<GoalDetail />} />
          <Route
            path="/employees"
            element={
              <RequireRouteAccess me={me.data} rolesAllowed={['hr_admin', 'hr_partner', 'manager']} allowSupervisor isManager={isManager} menuRoute="/employees">
                <EmployeeDirectory />
              </RequireRouteAccess>
            }
          />
          <Route
            path="/executive-dashboard"
            element={
              <RequireRouteAccess me={me.data} rolesAllowed={['hr_admin', 'hr_partner']} feature="feature_ph_payroll" menuRoute="/executive-dashboard">
                <ExecutiveDashboard />
              </RequireRouteAccess>
            }
          />
          <Route path="/ess" element={<EssPortal />} />
          <Route
            path="/offboarding"
            element={
              <RequireRouteAccess me={me.data} rolesAllowed={['hr_admin', 'hr_partner']} menuRoute="/offboarding">
                <OffboardingDashboard />
              </RequireRouteAccess>
            }
          />
          <Route path="/operations" element={<OperationsHub />} />
          <Route
            path="/recruitment"
            element={
              <RequireRouteAccess me={me.data} rolesAllowed={['hr_admin', 'hr_partner', 'manager']} menuRoute="/recruitment">
                <RecruitmentAndAudit />
              </RequireRouteAccess>
            }
          />
          <Route path="/employees/:employeeId/goals" element={<EmployeeGoals />} />
          <Route path="/employees/:employeeId/history" element={<EmployeeHistory />} />
          <Route path="/team" element={<Team />} />
          <Route path="/reviews" element={<Reviews />} />
          <Route path="/reviews/:id" element={<ReviewForm />} />
          <Route
            path="/review-admin"
            element={
              <RequireRouteAccess me={me.data} rolesAllowed={['hr_admin', 'hr_partner']} feature="feature_performance" menuRoute="/review-admin">
                <ReviewAdmin />
              </RequireRouteAccess>
            }
          />
          <Route
            path="/analytics"
            element={
              <RequireRouteAccess me={me.data} rolesAllowed={['hr_admin', 'hr_partner', 'manager']} allowSupervisor isManager={isManager} feature="feature_performance" menuRoute="/analytics">
                <Analytics />
              </RequireRouteAccess>
            }
          />
          <Route
            path="/reports"
            element={
              <RequireRouteAccess me={me.data} rolesAllowed={['hr_admin', 'hr_partner', 'manager']} menuRoute="/reports">
                <Reports />
              </RequireRouteAccess>
            }
          />
          <Route path="/requests" element={<Requests />} />
          <Route path="/competencies" element={<Competencies />} />
          <Route
            path="/setup"
            element={
              <RequireRouteAccess me={me.data} rolesAllowed={['hr_admin', 'hr_partner']} menuRoute="/setup">
                <Setup />
              </RequireRouteAccess>
            }
          />
          <Route path="/feedback" element={<Feedback />} />
          <Route path="/development" element={<Development />} />
          <Route path="/notifications" element={<Notifications />} />
          <Route path="/monitoring" element={<Monitoring />} />
          <Route path="/unit" element={<UnitDashboard />} />
          <Route path="/pips" element={<Pips />} />
          <Route
            path="/hr"
            element={
              <RequireRouteAccess me={me.data} rolesAllowed={['hr_admin', 'hr_partner']} menuRoute="/hr">
                <HrConsole />
              </RequireRouteAccess>
            }
          />
          <Route path="/kpis" element={<KpiLibrary />} />
          <Route path="/metrics" element={<Metrics />} />
          <Route path="/evaluations" element={<Evaluations />} />
          <Route path="/help" element={<HelpCenter />} />
          <Route path="*" element={<p className="text-muted">Page not found.</p>} />
          </Routes>
        </Suspense>
      </main>

      <HelpDrawer open={helpOpen} onClose={() => setHelpOpen(false)}
                  roles={me.data?.roles ?? []}
                  features={features} />
    </div>
  );
}
