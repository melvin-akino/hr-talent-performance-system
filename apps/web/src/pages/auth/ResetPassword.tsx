import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { resolveApiPath } from '../../auth';

function extractInitialToken(): string {
  try {
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const tok = hashParams.get('token');
    if (tok && tok.trim()) {
      return tok.trim();
    }
    const searchParams = new URLSearchParams(window.location.search);
    return (searchParams.get('token') ?? '').trim();
  } catch {
    return '';
  }
}

export default function ResetPassword() {
  const [token, setToken] = useState<string>(() => extractInitialToken());
  const [hasUrlToken] = useState<boolean>(() => Boolean(extractInitialToken()));
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (window.location.hash || window.location.search) {
      window.history.replaceState(null, '', '/reset-password');
    }
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!token.trim()) {
      setError('A valid activation or reset token is required.');
      return;
    }
    if (newPassword.length < 12) {
      setError('Password must be at least 12 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(resolveApiPath('/auth/reset-password'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: token.trim(), newPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || 'Reset link is invalid or has expired.');
      }
      setDone(true);
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: any) {
      setError(err?.message || 'Unable to set password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'var(--color-bg, #0f172a)',
      color: 'var(--color-fg, #f8fafc)',
      padding: '24px',
      fontFamily: 'var(--font-sans, system-ui, -apple-system, sans-serif)',
    }}>
      <div style={{
        width: '100%',
        maxWidth: '440px',
        backgroundColor: 'var(--color-surface, #1e293b)',
        border: '1px solid var(--color-border, #334155)',
        borderRadius: '8px',
        boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.4), 0 8px 10px -6px rgba(0, 0, 0, 0.3)',
        padding: '36px 32px',
      }}>
        <h1 style={{ margin: '0 0 8px 0', fontSize: '22px', fontWeight: 600 }}>
          Set Your Portal Password
        </h1>
        <p style={{ margin: '0 0 24px 0', fontSize: '14.5px', color: 'var(--color-muted, #94a3b8)', lineHeight: 1.5 }}>
          Choose a strong personal password of at least 12 characters to activate or recover your account.
        </p>

        {error && (
          <div style={{
            padding: '12px 14px',
            marginBottom: '18px',
            borderRadius: '6px',
            backgroundColor: 'rgba(239, 68, 68, 0.1)',
            border: '1px solid rgba(239, 68, 68, 0.3)',
            color: '#f87171',
            fontSize: '14.5px',
          }}>
            {error}
          </div>
        )}

        {done ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{
              padding: '14px 16px',
              borderRadius: '6px',
              backgroundColor: 'rgba(16, 185, 129, 0.1)',
              border: '1px solid rgba(16, 185, 129, 0.35)',
              color: '#6ee7b7',
              fontSize: '14.5px',
              lineHeight: 1.5,
            }}>
              Your password has been updated. You can now sign in with your work email and new password.
            </div>
            <Link
              to="/login"
              style={{
                display: 'block',
                textAlign: 'center',
                padding: '11px 16px',
                backgroundColor: '#2563eb',
                color: '#ffffff',
                borderRadius: '6px',
                fontSize: '15px',
                fontWeight: 500,
                textDecoration: 'none',
              }}
            >
              Sign In Now →
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {!hasUrlToken && (
              <div>
                <label style={{ display: 'block', fontSize: '14.5px', fontWeight: 500, marginBottom: '6px' }}>
                  Setup / Reset Token
                </label>
                <input
                  type="text"
                  required
                  placeholder="Paste one-time token from your invite or email"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    fontSize: '14.5px',
                    backgroundColor: 'var(--color-input-bg, #0f172a)',
                    border: '1px solid var(--color-border, #334155)',
                    borderRadius: '6px',
                    color: 'inherit',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
            )}

            <div>
              <label style={{ display: 'block', fontSize: '14.5px', fontWeight: 500, marginBottom: '6px' }}>
                New Password (min 12 characters)
              </label>
              <input
                type="password"
                required
                autoFocus={hasUrlToken}
                placeholder="••••••••••••"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  fontSize: '15px',
                  backgroundColor: 'var(--color-input-bg, #0f172a)',
                  border: '1px solid var(--color-border, #334155)',
                  borderRadius: '6px',
                  color: 'inherit',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '14.5px', fontWeight: 500, marginBottom: '6px' }}>
                Confirm New Password
              </label>
              <input
                type="password"
                required
                placeholder="••••••••••••"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  fontSize: '15px',
                  backgroundColor: 'var(--color-input-bg, #0f172a)',
                  border: '1px solid var(--color-border, #334155)',
                  borderRadius: '6px',
                  color: 'inherit',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            <button
              type="submit"
              disabled={loading || !token.trim() || !newPassword || !confirmPassword}
              style={{
                padding: '11px 16px',
                backgroundColor: '#2563eb',
                color: '#ffffff',
                border: 'none',
                borderRadius: '6px',
                fontSize: '15px',
                fontWeight: 500,
                cursor: loading ? 'not-allowed' : 'pointer',
                opacity: loading ? 0.7 : 1,
              }}
            >
              {loading ? 'Saving...' : 'Save New Password'}
            </button>
          </form>
        )}

        <div style={{
          marginTop: '24px',
          paddingTop: '16px',
          borderTop: '1px solid var(--color-border, #334155)',
          fontSize: '14.5px',
          display: 'flex',
          justifyContent: 'space-between',
        }}>
          <Link to="/login" style={{ color: '#60a5fa', textDecoration: 'none' }}>
            ← Back to Sign In
          </Link>
          <Link to="/forgot-password" style={{ color: 'var(--color-muted, #94a3b8)', textDecoration: 'none' }}>
            Request new link →
          </Link>
        </div>
      </div>
    </div>
  );
}
