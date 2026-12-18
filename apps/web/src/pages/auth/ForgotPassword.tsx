import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { resolveApiPath } from '../../auth';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [submittedMessage, setSubmittedMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch(resolveApiPath('/auth/forgot-password'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || 'Unable to process password reset request.');
      }
      setSubmittedMessage(
        data.message ||
          'If an active account matches that email, a password reset link has been sent.',
      );
    } catch (err: any) {
      setError(err?.message || 'Unable to process request right now.');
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
          Reset your password
        </h1>
        <p style={{ margin: '0 0 24px 0', fontSize: '14.5px', color: 'var(--color-muted, #94a3b8)', lineHeight: 1.5 }}>
          Enter your work email and we will send a one-time password reset link. If your organization does not use email delivery, ask your HR Administrator to generate an activation or reset link.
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

        {submittedMessage ? (
          <div style={{
            padding: '14px 16px',
            borderRadius: '6px',
            backgroundColor: 'rgba(16, 185, 129, 0.1)',
            border: '1px solid rgba(16, 185, 129, 0.35)',
            color: '#6ee7b7',
            fontSize: '14.5px',
            lineHeight: 1.5,
            marginBottom: '20px',
          }}>
            {submittedMessage}
          </div>
        ) : (
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '14.5px', fontWeight: 500, marginBottom: '6px' }}>
                Work Email
              </label>
              <input
                type="email"
                required
                autoFocus
                placeholder="name@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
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
              disabled={loading || !email.trim()}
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
              {loading ? 'Sending...' : 'Send Reset Link'}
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
          <Link to="/reset-password" style={{ color: 'var(--color-muted, #94a3b8)', textDecoration: 'none' }}>
            Have a reset token? →
          </Link>
        </div>
      </div>
    </div>
  );
}
