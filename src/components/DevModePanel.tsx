import { useEffect, useState } from 'react';
import type { UserRecord } from '../core/types.ts';
import { API_BASE, apiFetch } from '../utils/apiBase.ts';
import { DevRoleSelector, type DevProfile } from './DevRoleSelector.tsx';

/** Вхід без пароля для розробника. Показується лише коли сервер запущено з DEV_MODE=1. */
export function DevModePanel({ onAuthenticated }: { onAuthenticated: (user: UserRecord, token: string) => void }) {
  const [enabled, setEnabled] = useState(false);
  const [keyRequired, setKeyRequired] = useState(false);
  const [key, setKey] = useState('');
  const [profile, setProfile] = useState<DevProfile>({ role: 'user', plan: 'pro' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch(API_BASE + '/api/dev/status')
      .then((r) => r.json())
      .then((data: { enabled: boolean; keyRequired: boolean }) => {
        setEnabled(data.enabled);
        setKeyRequired(data.keyRequired);
      })
      .catch(() => setEnabled(false));
  }, []);

  if (!enabled) return null;

  const enter = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch(API_BASE + '/api/dev/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...profile, key }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Не вдалося увійти');
      onAuthenticated(data.user as UserRecord, data.token as string);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-6 rounded-2xl border border-dashed border-[var(--card-border)] p-4" aria-label="Режим розробника">
      <h2 className="text-[13px] font-semibold text-[var(--text)]">Dev mode</h2>
      <p className="mt-0.5 mb-3 text-[12px] text-[var(--muted)]">Вхід без пароля й оплати — оберіть роль і тариф для перевірки.</p>
      {keyRequired && (
        <input
          type="password"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="Ключ dev mode"
          autoComplete="off"
          aria-label="Ключ dev mode"
          className="mb-4 w-full text-sm macpaw-input px-3.5 py-2.5"
        />
      )}
      <DevRoleSelector value={profile} onChange={setProfile} disabled={busy} />
      <button
        type="button"
        onClick={() => void enter()}
        disabled={busy || (keyRequired && !key)}
        className="mt-4 w-full macpaw-btn-primary py-2.5 text-[13px] font-semibold rounded-full cursor-pointer disabled:opacity-60"
      >
        {busy ? 'Входимо…' : 'Увійти в dev mode'}
      </button>
      {error && (
        <p role="alert" className="mt-2 text-[12px] text-[var(--badge-high-text)]">
          {error}
        </p>
      )}
    </section>
  );
}
