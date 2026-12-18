import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, logout } from '../../auth';
import { ErrorNote } from '../../components/ui';
import { Btn, Card } from '../../components/ds';

export default function ForcePasswordChange({ email }: { email?: string | null }) {
  const qc = useQueryClient();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  const mut = useMutation({
    mutationFn: (payload: { currentPassword: string; newPassword: string }) =>
      api<{ updated: boolean }>('/auth/change-password', { method: 'POST', body: payload }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['me'] });
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setValidationError(null);
    if (newPassword.length < 12) {
      setValidationError('New password must be at least 12 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setValidationError('New password and confirmation do not match.');
      return;
    }
    if (newPassword === currentPassword) {
      setValidationError('New password must differ from your temporary password.');
      return;
    }
    mut.mutate({ currentPassword, newPassword });
  };

  return (
    <div style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '24px',
      background: 'var(--color-bg)',
    }}>
      <div style={{ width: '100%', maxWidth: '460px' }}>
        <Card accent elevated kicker="First-Login Security Check">
          <h2 style={{ margin: '0 0 8px 0', fontSize: '20px' }}>Update Your Temporary Password</h2>
          <p className="card-body" style={{ marginBottom: 16 }}>
            Your administrator provisioned a temporary password{email ? ` for ${email}` : ''}. Choose a personal password (at least 12 characters) before entering the workspace.
          </p>

          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: 4 }}>Temporary Password</label>
              <input
                type="password"
                required
                autoFocus
                className="input"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: 4 }}>New Password (min 12 chars)</label>
              <input
                type="password"
                required
                className="input"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: 4 }}>Confirm New Password</label>
              <input
                type="password"
                required
                className="input"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </div>

            <ErrorNote error={validationError || mut.error} />

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
              <Btn type="button" variant="ghost" onClick={() => void logout()}>
                Sign out
              </Btn>
              <Btn
                type="submit"
                variant="primary"
                disabled={mut.isPending || !currentPassword || !newPassword || !confirmPassword}
              >
                {mut.isPending ? 'Updating...' : 'Save & Enter Workspace'}
              </Btn>
            </div>
          </form>
        </Card>
      </div>
    </div>
  );
}
