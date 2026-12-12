import { useState, useEffect, useCallback } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { currentUser } from '../../auth';

const KIOSK_TOKEN_STORAGE_KEY = 'hr_kiosk_token';

function readInitialKioskToken(): string | null {
  try {
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const searchParams = new URLSearchParams(window.location.search);
    const fromUrl = hashParams.get('kioskToken') || searchParams.get('kioskToken');
    if (fromUrl && fromUrl.trim()) {
      const cleaned = fromUrl.trim();
      window.localStorage.setItem(KIOSK_TOKEN_STORAGE_KEY, cleaned);
      window.history.replaceState(null, '', window.location.pathname);
      return cleaned;
    }
    return window.localStorage.getItem(KIOSK_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

interface KioskPunchResponse {
  message: string;
  employee: {
    id: string;
    employee_number: string;
    first_name: string;
    last_name: string;
    department_id?: string;
  };
  record: {
    id: string;
    work_date: string;
    clock_in?: string | null;
    clock_out?: string | null;
    status: string;
  };
}

interface Branch {
  id: string;
  code?: string;
  name: string;
  city?: string;
  region?: string;
}

interface KioskInfoResponse {
  orgId: string;
  branchId: string | null;
  branches: Branch[];
}

export default function KioskTerminal() {
  const [time, setTime] = useState(new Date());
  const [kioskToken, setKioskToken] = useState<string | null>(() => readInitialKioskToken());
  const [pairingTokenInput, setPairingTokenInput] = useState('');
  const [pairingError, setPairingError] = useState<string | null>(null);
  const [employeeNumber, setEmployeeNumber] = useState('');
  const [pin, setPin] = useState('');
  const [activeInput, setActiveInput] = useState<'empNo' | 'pin'>('empNo');
  const [punchType, setPunchType] = useState<'clock_in' | 'clock_out'>('clock_in');
  const [selectedBranchId, setSelectedBranchId] = useState<string>('');
  const [successInfo, setSuccessInfo] = useState<KioskPunchResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [resetCountdown, setResetCountdown] = useState<number>(0);

  // Clock ticker
  useEffect(() => {
    const timer = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Countdown timer for automatic reset after successful punch
  useEffect(() => {
    if (resetCountdown <= 0) {
      if (successInfo) {
        setSuccessInfo(null);
        setEmployeeNumber('');
        setPin('');
        setActiveInput('empNo');
      }
      return;
    }
    const cd = setTimeout(() => setResetCountdown((c) => c - 1), 1000);
    return () => clearTimeout(cd);
  }, [resetCountdown, successInfo]);

  const buildKioskHeaders = useCallback(async (includeJsonContentType = false): Promise<Record<string, string>> => {
    const headers: Record<string, string> = {};
    if (includeJsonContentType) headers['Content-Type'] = 'application/json';
    if (kioskToken) {
      headers['X-Kiosk-Token'] = kioskToken;
    } else {
      const user = await currentUser();
      if (user?.access_token) {
        headers['Authorization'] = `Bearer ${user.access_token}`;
      }
    }
    return headers;
  }, [kioskToken]);

  const sessionUserQuery = useQuery({
    queryKey: ['kiosk-session-user'],
    queryFn: () => currentUser(),
    staleTime: 60_000,
  });

  // Fetch kiosk scope & branches directly via fetch so 401 never triggers /login redirect
  const kioskInfoQuery = useQuery<KioskInfoResponse | null>({
    queryKey: ['kiosk-info', kioskToken, Boolean(sessionUserQuery.data?.access_token)],
    queryFn: async () => {
      const headers = await buildKioskHeaders(false);
      if (!headers['X-Kiosk-Token'] && !headers['Authorization']) {
        return null;
      }
      const res = await fetch('/api/attendance/kiosk/info', { headers });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          return null;
        }
        throw new Error(`Kiosk status check failed (${res.status})`);
      }
      return (await res.json()) as KioskInfoResponse;
    },
    retry: false,
  });

  useEffect(() => {
    if (kioskInfoQuery.data?.branchId && !selectedBranchId) {
      setSelectedBranchId(kioskInfoQuery.data.branchId);
    }
  }, [kioskInfoQuery.data?.branchId, selectedBranchId]);

  const pairDeviceMutation = useMutation({
    mutationFn: async () => {
      setPairingError(null);
      const user = await currentUser();
      if (!user?.access_token) {
        throw new Error('Sign in as HR or Manager or paste a kiosk token.');
      }
      const res = await fetch('/api/attendance/kiosk/token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${user.access_token}`,
        },
        body: JSON.stringify({ branchId: selectedBranchId || undefined }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.message || `Unable to pair kiosk (${res.status})`);
      }
      const data = (await res.json()) as { token: string };
      window.localStorage.setItem(KIOSK_TOKEN_STORAGE_KEY, data.token);
      setKioskToken(data.token);
      return data.token;
    },
    onError: (err: any) => {
      setPairingError(err?.message || 'Unable to pair terminal.');
    },
  });

  const handleSaveManualToken = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = pairingTokenInput.trim();
    if (!cleaned) {
      setPairingError('Paste a valid kiosk terminal token from HR.');
      return;
    }
    setPairingError(null);
    window.localStorage.setItem(KIOSK_TOKEN_STORAGE_KEY, cleaned);
    setKioskToken(cleaned);
    setPairingTokenInput('');
  };

  const handleUnpairDevice = () => {
    window.localStorage.removeItem(KIOSK_TOKEN_STORAGE_KEY);
    setKioskToken(null);
    setSuccessInfo(null);
    setErrorMessage(null);
  };

  const punchMutation = useMutation({
    mutationFn: async () => {
      setErrorMessage(null);
      const headers = await buildKioskHeaders(true);
      if (!headers['X-Kiosk-Token'] && !headers['Authorization']) {
        throw new Error('Kiosk terminal is not paired. Please pair this device first.');
      }
      const res = await fetch('/api/attendance/kiosk/punch', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          employeeNumber: employeeNumber.trim(),
          pin: pin.trim(),
          punchType,
          branchId: selectedBranchId || undefined,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.message || `Verification failed (${res.status})`);
      }
      return (await res.json()) as KioskPunchResponse;
    },
    onSuccess: (data) => {
      setSuccessInfo(data);
      setResetCountdown(5);
    },
    onError: (err: any) => {
      const msg = err?.message || 'Biometric terminal verification failed. Please check your credentials or contact HR.';
      setErrorMessage(msg);
    },
  });

  const handleKeyPress = useCallback((char: string) => {
    if (activeInput === 'empNo') {
      setEmployeeNumber((prev) => prev + char);
    } else if (/^\d$/.test(char)) {
      setPin((prev) => (prev.length < 8 ? prev + char : prev));
    }
  }, [activeInput]);

  const handleBackspace = useCallback(() => {
    if (activeInput === 'empNo') {
      setEmployeeNumber((prev) => prev.slice(0, -1));
    } else {
      setPin((prev) => prev.slice(0, -1));
    }
  }, [activeInput]);

  const handleClear = useCallback(() => {
    if (activeInput === 'empNo') {
      setEmployeeNumber('');
    } else {
      setPin('');
    }
  }, [activeInput]);

  const handleSubmit = useCallback((e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!employeeNumber.trim()) {
      setActiveInput('empNo');
      setErrorMessage('Please enter your Employee Number');
      return;
    }
    if (!pin.trim()) {
      setActiveInput('pin');
      setErrorMessage('Please enter your 4-8 digit Passcode');
      return;
    }
    punchMutation.mutate();
  }, [employeeNumber, pin, punchMutation]);

  const isPaired = Boolean(kioskInfoQuery.data);

  useEffect(() => {
    if (!isPaired || successInfo) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'Tab') {
        e.preventDefault();
        setActiveInput((prev) => (prev === 'empNo' ? 'pin' : 'empNo'));
        return;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        handleClear();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (activeInput === 'empNo' && employeeNumber.trim() && !pin.trim()) {
          setActiveInput('pin');
        } else {
          handleSubmit();
        }
        return;
      }
      if (/^[a-zA-Z0-9-]$/.test(e.key)) {
        if (activeInput === 'empNo' || /^\d$/.test(e.key)) {
          e.preventDefault();
          handleKeyPress(e.key);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isPaired, successInfo, activeInput, employeeNumber, pin, handleBackspace, handleClear, handleKeyPress, handleSubmit]);

  const timeFormatted = time.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });

  const dateFormatted = time.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });

  return (
    <div style={{
      minHeight: '100vh',
      backgroundColor: '#090d16',
      color: '#f8fafc',
      fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      display: 'flex',
      flexDirection: 'column',
      userSelect: 'none',
    }}>
      {/* Top Bar */}
      <header style={{
        padding: '16px 32px',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        borderBottom: '1px solid #1e293b',
        backgroundColor: '#0f172a',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div style={{
            width: '42px',
            height: '42px',
            borderRadius: '10px',
            backgroundColor: '#2563eb',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#fff',
            fontWeight: 800,
            fontSize: '20px',
            boxShadow: '0 0 20px rgba(37,99,235,0.4)',
          }}>
            ⚡
          </div>
          <div>
            <h1 style={{ fontSize: '18px', fontWeight: 700, margin: 0, letterSpacing: '-0.02em', color: '#f8fafc' }}>
              HR Biometric Terminal
            </h1>
            <p style={{ margin: 0, fontSize: '15px', color: '#94a3b8' }}>
              Pin & Badge Kiosk • DOLE Certified DTR Punch Station
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
          {kioskInfoQuery.data?.branches && kioskInfoQuery.data.branches.length > 0 && (
            <select
              value={selectedBranchId}
              onChange={(e) => setSelectedBranchId(e.target.value)}
              style={{
                backgroundColor: '#1e293b',
                color: '#f8fafc',
                border: '1px solid #334155',
                borderRadius: '8px',
                padding: '8px 14px',
                fontSize: '14.5px',
                outline: 'none',
              }}
            >
              <option value="">🏢 Main Office / All Branches</option>
              {kioskInfoQuery.data.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} {b.city ? `(${b.city})` : b.region ? `(${b.region})` : ''}
                </option>
              ))}
            </select>
          )}

          {kioskToken && (
            <button
              type="button"
              onClick={handleUnpairDevice}
              style={{
                fontSize: '13.5px',
                color: '#cbd5e1',
                backgroundColor: 'transparent',
                padding: '6px 12px',
                border: '1px solid #334155',
                borderRadius: '6px',
                cursor: 'pointer',
              }}
            >
              Unpair Device
            </button>
          )}

          <a
            href="/"
            style={{
              fontSize: '14.5px',
              color: '#94a3b8',
              textDecoration: 'none',
              padding: '6px 12px',
              border: '1px solid #334155',
              borderRadius: '6px',
            }}
          >
            Exit to Portal →
          </a>
        </div>
      </header>

      {/* Main Terminal Screen */}
      <main style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
      }}>
        {/* Live Digital Clock */}
        <div style={{ textAlign: 'center', marginBottom: '28px' }}>
          <div style={{
            fontSize: 'clamp(44px, 7vw, 68px)',
            fontWeight: 800,
            letterSpacing: '0.04em',
            color: '#38bdf8',
            fontVariantNumeric: 'tabular-nums',
            textShadow: '0 0 35px rgba(56, 189, 248, 0.35)',
          }}>
            {timeFormatted}
          </div>
          <div style={{ fontSize: '18px', color: '#94a3b8', marginTop: '4px', fontWeight: 500 }}>
            {dateFormatted}
          </div>
        </div>

        {/* Kiosk Pairing Gate / Punch Feedback / Kiosk Keypad */}
        {kioskInfoQuery.isLoading ? (
          <div style={{ color: '#94a3b8', fontSize: '16px', padding: '24px' }}>
            Verifying kiosk terminal authorization...
          </div>
        ) : !isPaired ? (
          <div style={{
            width: '100%',
            maxWidth: '520px',
            backgroundColor: '#0f172a',
            border: '1px solid #334155',
            borderRadius: '20px',
            padding: '28px',
            boxShadow: '0 20px 45px rgba(0,0,0,0.5)',
          }}>
            <h2 style={{ margin: '0 0 8px 0', fontSize: '20px', color: '#f8fafc' }}>
              Pair Kiosk Terminal
            </h2>
            <p style={{ margin: '0 0 18px 0', fontSize: '14.5px', color: '#94a3b8', lineHeight: 1.5 }}>
              This biometric station requires an HR-provisioned device token or an active HR/Manager session to clock employees in and out.
            </p>

            {pairingError && (
              <div style={{
                backgroundColor: 'rgba(239, 68, 68, 0.15)',
                border: '1px solid #ef4444',
                color: '#fca5a5',
                padding: '10px 14px',
                borderRadius: '8px',
                marginBottom: '16px',
                fontSize: '14px',
              }}>
                {pairingError}
              </div>
            )}

            {sessionUserQuery.data?.access_token ? (
              <button
                type="button"
                disabled={pairDeviceMutation.isPending}
                onClick={() => pairDeviceMutation.mutate()}
                style={{
                  width: '100%',
                  padding: '14px',
                  borderRadius: '10px',
                  border: 'none',
                  backgroundColor: '#2563eb',
                  color: '#ffffff',
                  fontSize: '15px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  marginBottom: '18px',
                }}
              >
                {pairDeviceMutation.isPending ? 'Pairing Terminal...' : 'Pair This Terminal with Current HR/Manager Session'}
              </button>
            ) : (
              <div style={{ marginBottom: '16px', fontSize: '13.5px', color: '#cbd5e1' }}>
                Open the kiosk link from <strong>Attendance → Kiosk Terminal Setup</strong> or paste a pairing token below.
              </div>
            )}

            <form onSubmit={handleSaveManualToken} style={{ display: 'grid', gap: '10px' }}>
              <label style={{ fontSize: '13.5px', fontWeight: 600, color: '#cbd5e1' }}>
                Manual Kiosk Token
              </label>
              <input
                type="password"
                value={pairingTokenInput}
                onChange={(e) => setPairingTokenInput(e.target.value)}
                placeholder="Paste kiosk pairing token..."
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: '10px 12px',
                  borderRadius: '8px',
                  border: '1px solid #334155',
                  backgroundColor: '#090d16',
                  color: '#f8fafc',
                  fontSize: '14px',
                }}
              />
              <button
                type="submit"
                style={{
                  padding: '12px',
                  borderRadius: '8px',
                  border: '1px solid #334155',
                  backgroundColor: '#1e293b',
                  color: '#f8fafc',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Save Device Token
              </button>
            </form>
          </div>
        ) : successInfo ? (
          <div style={{
            width: '100%',
            maxWidth: '560px',
            backgroundColor: '#064e3b',
            border: '2px solid #10b981',
            borderRadius: '20px',
            padding: '36px 32px',
            textAlign: 'center',
            boxShadow: '0 25px 50px -12px rgba(16, 185, 129, 0.3)',
            animation: 'fadeIn 0.3s ease',
          }}>
            <div style={{
              width: '72px',
              height: '72px',
              borderRadius: '50%',
              backgroundColor: '#10b981',
              color: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '36px',
              margin: '0 auto 16px auto',
              boxShadow: '0 0 25px rgba(16, 185, 129, 0.6)',
            }}>
              ✓
            </div>
            <h2 style={{ fontSize: '24px', fontWeight: 700, margin: '0 0 8px 0', color: '#ecfdf5' }}>
              {successInfo.message}
            </h2>
            <div style={{ fontSize: '18px', color: '#a7f3d0', fontWeight: 600 }}>
              {successInfo.employee.first_name} {successInfo.employee.last_name}
            </div>
            <div style={{ fontSize: '15px', color: '#6ee7b7', marginTop: '4px' }}>
              Employee No: {successInfo.employee.employee_number}
            </div>
            <div style={{
              marginTop: '20px',
              padding: '12px',
              backgroundColor: 'rgba(0,0,0,0.25)',
              borderRadius: '10px',
              fontSize: '14.5px',
              color: '#d1fae5',
            }}>
              Recorded at: {new Date().toLocaleTimeString()} • Status: Active DOLE Record
            </div>
            <div style={{ marginTop: '18px', fontSize: '15px', color: '#6ee7b7' }}>
              Screen resets automatically in <strong>{resetCountdown}</strong> seconds...
            </div>
          </div>
        ) : (
          <div style={{
            width: '100%',
            maxWidth: '540px',
            backgroundColor: '#0f172a',
            border: '1px solid #1e293b',
            borderRadius: '20px',
            padding: '28px',
            boxShadow: '0 20px 45px rgba(0,0,0,0.5)',
          }}>
            {/* Punch Mode Switcher */}
            <div style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '10px',
              marginBottom: '20px',
              backgroundColor: '#1e293b',
              padding: '6px',
              borderRadius: '12px',
            }}>
              <button
                type="button"
                onClick={() => setPunchType('clock_in')}
                style={{
                  padding: '12px',
                  borderRadius: '8px',
                  border: 'none',
                  fontWeight: 700,
                  fontSize: '15px',
                  cursor: 'pointer',
                  backgroundColor: punchType === 'clock_in' ? '#10b981' : 'transparent',
                  color: punchType === 'clock_in' ? '#ffffff' : '#94a3b8',
                  transition: 'all 0.15s ease',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                }}
              >
                <span>🟢</span> Clock In (Morning / Shift Start)
              </button>
              <button
                type="button"
                onClick={() => setPunchType('clock_out')}
                style={{
                  padding: '12px',
                  borderRadius: '8px',
                  border: 'none',
                  fontWeight: 700,
                  fontSize: '15px',
                  cursor: 'pointer',
                  backgroundColor: punchType === 'clock_out' ? '#ef4444' : 'transparent',
                  color: punchType === 'clock_out' ? '#ffffff' : '#94a3b8',
                  transition: 'all 0.15s ease',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                }}
              >
                <span>🔴</span> Clock Out (Shift End)
              </button>
            </div>

            {/* Error Message */}
            {errorMessage && (
              <div style={{
                backgroundColor: 'rgba(239, 68, 68, 0.15)',
                border: '1px solid #ef4444',
                color: '#fca5a5',
                padding: '12px 16px',
                borderRadius: '8px',
                marginBottom: '18px',
                fontSize: '14.5px',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}>
                <span>⚠️</span>
                <div>{errorMessage}</div>
              </div>
            )}

            {/* Input Selectors */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '16px' }}>
              {/* Employee No Box */}
              <div
                onClick={() => setActiveInput('empNo')}
                style={{
                  border: `2px solid ${activeInput === 'empNo' ? '#38bdf8' : '#334155'}`,
                  borderRadius: '12px',
                  padding: '10px 14px',
                  backgroundColor: '#090d16',
                  cursor: 'pointer',
                  transition: 'border-color 0.2s',
                }}
              >
                <div style={{ fontSize: '14.5px', textTransform: 'uppercase', color: '#94a3b8', fontWeight: 600 }}>
                  1. Employee ID / No.
                </div>
                <div style={{
                  fontSize: '20px',
                  fontWeight: 700,
                  color: employeeNumber ? '#ffffff' : '#475569',
                  minHeight: '28px',
                  marginTop: '4px',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}>
                  {employeeNumber || 'Tap to enter'}
                </div>
              </div>

              {/* Passcode / PIN Box */}
              <div
                onClick={() => setActiveInput('pin')}
                style={{
                  border: `2px solid ${activeInput === 'pin' ? '#38bdf8' : '#334155'}`,
                  borderRadius: '12px',
                  padding: '10px 14px',
                  backgroundColor: '#090d16',
                  cursor: 'pointer',
                  transition: 'border-color 0.2s',
                }}
              >
                <div style={{ fontSize: '14.5px', textTransform: 'uppercase', color: '#94a3b8', fontWeight: 600 }}>
                  2. Passcode (4-8 Digits)
                </div>
                <div style={{
                  fontSize: '22px',
                  fontWeight: 700,
                  color: pin ? '#38bdf8' : '#475569',
                  minHeight: '28px',
                  marginTop: '4px',
                  letterSpacing: '0.25em',
                }}>
                  {pin ? '•'.repeat(pin.length) : '••••'}
                </div>
              </div>
            </div>

            {/* Keyboard input active via window keydown listener (Tab switches field, Enter submits) */}

            {/* Touch Numpad */}
            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 1fr)',
              gap: '10px',
              marginBottom: '16px',
            }}>
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                <button
                  key={digit}
                  type="button"
                  onClick={() => handleKeyPress(digit)}
                  style={{
                    backgroundColor: '#1e293b',
                    color: '#f8fafc',
                    border: '1px solid #334155',
                    borderRadius: '12px',
                    fontSize: '24px',
                    fontWeight: 600,
                    padding: '16px 0',
                    cursor: 'pointer',
                    outline: 'none',
                    transition: 'background-color 0.1s, transform 0.05s',
                  }}
                  onMouseDown={(e) => (e.currentTarget.style.backgroundColor = '#334155')}
                  onMouseUp={(e) => (e.currentTarget.style.backgroundColor = '#1e293b')}
                >
                  {digit}
                </button>
              ))}

              {/* Clear */}
              <button
                type="button"
                onClick={handleClear}
                style={{
                  backgroundColor: '#374151',
                  color: '#fca5a5',
                  border: '1px solid #4b5563',
                  borderRadius: '12px',
                  fontSize: '16px',
                  fontWeight: 700,
                  padding: '16px 0',
                  cursor: 'pointer',
                }}
              >
                CLEAR
              </button>

              {/* Zero */}
              <button
                type="button"
                onClick={() => handleKeyPress('0')}
                style={{
                  backgroundColor: '#1e293b',
                  color: '#f8fafc',
                  border: '1px solid #334155',
                  borderRadius: '12px',
                  fontSize: '24px',
                  fontWeight: 600,
                  padding: '16px 0',
                  cursor: 'pointer',
                }}
              >
                0
              </button>

              {/* Backspace */}
              <button
                type="button"
                onClick={handleBackspace}
                style={{
                  backgroundColor: '#374151',
                  color: '#cbd5e1',
                  border: '1px solid #4b5563',
                  borderRadius: '12px',
                  fontSize: '20px',
                  fontWeight: 700,
                  padding: '16px 0',
                  cursor: 'pointer',
                }}
              >
                ⌫
              </button>
            </div>

            {/* Submit Action Button */}
            <button
              type="button"
              onClick={() => handleSubmit()}
              disabled={punchMutation.isPending}
              style={{
                width: '100%',
                padding: '16px',
                borderRadius: '12px',
                border: 'none',
                backgroundColor: punchType === 'clock_in' ? '#2563eb' : '#dc2626',
                color: '#ffffff',
                fontSize: '17px',
                fontWeight: 700,
                cursor: 'pointer',
                boxShadow: punchType === 'clock_in'
                  ? '0 10px 25px rgba(37, 99, 235, 0.4)'
                  : '0 10px 25px rgba(220, 38, 38, 0.4)',
                opacity: punchMutation.isPending ? 0.7 : 1,
                transition: 'transform 0.1s',
              }}
            >
              {punchMutation.isPending
                ? 'Verifying Pin & Recording DTR...'
                : punchType === 'clock_in'
                ? 'VERIFY & CLOCK IN'
                : 'VERIFY & CLOCK OUT'}
            </button>

            <div style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginTop: '16px',
              fontSize: '14px',
              color: '#64748b',
            }}>
              <div>Keyboard supported (Tab to switch field, Enter to punch)</div>
              <div>Paired Kiosk Active</div>
            </div>
          </div>
        )}
      </main>

      {/* Terminal Footer */}
      <footer style={{
        padding: '12px 32px',
        textAlign: 'center',
        fontSize: '15px',
        color: '#64748b',
        borderTop: '1px solid #1e293b',
        backgroundColor: '#0f172a',
      }}>
        © 2026 Summit HR Enterprise Biometrics • Secure RLS Multi-Tenant Architecture • DOLE Labor Code of the Philippines
      </footer>
    </div>
  );
}
