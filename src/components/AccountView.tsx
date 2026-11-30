import { useEffect, useId, useState, type FormEvent } from 'react';
import { Check, LogOut } from 'lucide-react';
import type { GroupRecord, PlanId, UserRecord } from '../core/types.ts';
import { PLANS, TRIAL_DAYS, planName } from '../core/plans.ts';
import { API_BASE, apiFetch } from '../utils/apiBase.ts';
import { formatUaDateLong } from '../utils/dateFormat.ts';
import { plural } from './ComparisonOverview.tsx';
import { DevRoleSelector, type DevProfile } from './DevRoleSelector.tsx';
import { PageHeader } from './PageHeader.tsx';

async function accountRequest<T>(path: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown): Promise<T> {
  let token: string | null = null;
  try {
    token = localStorage.getItem('norma_auth_token');
  } catch {
    // storage unavailable
  }
  const res = await apiFetch(API_BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || 'Не вдалося зберегти');
  return data as T;
}

export function daysLeft(iso: string | null): number {
  if (!iso) return 0;
  return Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000));
}

/** Short status for the sidebar and header, e.g. "Pro · пробний, 6 днів". */
export function planStatusLabel(user: UserRecord | null): string {
  const sub = user?.subscription;
  if (!sub || sub.status === 'free') return 'Базовий план';
  if (sub.status === 'trial') {
    const d = daysLeft(sub.trialEndsAt);
    return `${planName(sub.plan)} · пробний, ${d} ${plural(d, ['день', 'дні', 'днів'])}`;
  }
  return planName(sub.plan);
}

const inputClass = 'w-full text-sm macpaw-input px-3.5 py-2.5';

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="macpaw-card px-5 py-5 sm:px-8 sm:py-7">
      <h2 className="text-[15px] font-semibold text-[var(--text)]">{title}</h2>
      {description && <p className="mt-1 text-[13px] text-[var(--muted)] leading-relaxed">{description}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

function Status({ error, ok }: { error: string | null; ok: string | null }) {
  if (error)
    return (
      <p role="alert" className="text-[13px] text-[var(--badge-high-text)]">
        {error}
      </p>
    );
  if (ok)
    return (
      <p role="status" className="text-[13px] text-[var(--badge-clean-text)]">
        {ok}
      </p>
    );
  return null;
}

/* ---------- Profile ---------- */

function ProfileSection({ user, onUpdated }: { user: UserRecord; onUpdated: (u: UserRecord) => void }) {
  const uid = useId();
  const [name, setName] = useState(user.name);
  const [role, setRole] = useState(user.role);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const dirty = name.trim() !== user.name || role.trim() !== user.role;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setOk(null);
    if (!name.trim()) return setError('Вкажіть ім’я');
    setBusy(true);
    try {
      const { user: updated } = await accountRequest<{ user: UserRecord }>('/api/account/profile', 'PATCH', { name, role });
      onUpdated(updated);
      setOk('Збережено');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Профіль">
      <form onSubmit={submit} className="grid sm:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <label htmlFor={`${uid}-name`} className="text-[13px] font-medium text-[var(--text)]">
            Ім’я та прізвище
          </label>
          <input id={`${uid}-name`} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="name" className={inputClass} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`${uid}-role`} className="text-[13px] font-medium text-[var(--text)]">
            Посада
          </label>
          <input
            id={`${uid}-role`}
            value={role}
            onChange={(e) => setRole(e.target.value)}
            maxLength={120}
            autoComplete="organization-title"
            className={inputClass}
          />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <span className="text-[13px] font-medium text-[var(--text)]">Пошта</span>
          <p className="text-sm text-[var(--muted)]">{user.email}</p>
        </div>
        <div className="sm:col-span-2 flex items-center gap-4">
          <button
            type="submit"
            disabled={busy || !dirty}
            className="macpaw-btn-primary px-5 py-2.5 text-[13px] font-semibold rounded-full cursor-pointer disabled:opacity-40 disabled:cursor-default"
          >
            {busy ? 'Зберігаємо…' : 'Зберегти'}
          </button>
          <Status error={error} ok={ok} />
        </div>
      </form>
    </Section>
  );
}

/* ---------- Subscription ---------- */

function SubscriptionSection({ user, onUpdated }: { user: UserRecord; onUpdated: (u: UserRecord) => void }) {
  const sub = user.subscription ?? { plan: 'free' as PlanId, status: 'free' as const, trialEndsAt: null, trialUsed: false };
  const [busyPlan, setBusyPlan] = useState<PlanId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paymentNote, setPaymentNote] = useState<PlanId | null>(null);

  const [pendingCancel, setPendingCancel] = useState(false);
  const isGroupMember = user.group?.memberRole === 'member';
  const isGroupAdmin = user.group?.memberRole === 'admin' && sub.plan === 'team';

  const changePlan = async (plan: PlanId) => {
    setError(null);
    setPaymentNote(null);
    setBusyPlan(plan);
    try {
      const { user: updated } = await accountRequest<{ user: UserRecord }>('/api/account/plan', 'POST', { plan });
      onUpdated(updated);
      setPendingCancel(false);
    } catch (err) {
      const message = (err as Error).message;
      if (plan !== 'free' && sub.trialUsed) setPaymentNote(plan);
      else setError(message);
    } finally {
      setBusyPlan(null);
    }
  };

  const left = daysLeft(sub.trialEndsAt);
  const summary =
    sub.status === 'trial'
      ? `Пробний період ${planName(sub.plan)}: ${left} ${plural(left, ['день', 'дні', 'днів'])}, до ${formatUaDateLong(sub.trialEndsAt?.slice(0, 10))}. Після нього акаунт повернеться на Базовий план — дані збережуться.`
      : sub.status === 'active'
        ? `Активна підписка ${planName(sub.plan)}.`
        : sub.trialUsed
          ? 'Зараз у вас Базовий план. Пробний період уже використано.'
          : `Зараз у вас Базовий план. Спробуйте Pro чи Команду ${TRIAL_DAYS} днів безкоштовно — без картки.`;

  return (
    <Section title="Підписка" description={summary}>
      <div className="grid md:grid-cols-3 gap-3">
        {PLANS.map((plan) => {
          const current = sub.plan === plan.id;
          const recommended = plan.id === 'pro';
          return (
            <div
              key={plan.id}
              className={`flex flex-col rounded-2xl p-5 border ${
                current ? 'border-[var(--text)]' : 'border-[var(--card-border)]'
              } ${recommended && !current ? 'bg-[var(--fill-1)]' : ''}`}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[15px] font-semibold text-[var(--text)]">{plan.name}</h3>
                {current ? (
                  <span className="text-[11px] font-semibold text-[var(--text)]">
                    {sub.status === 'trial' ? 'Пробний' : 'Ваш план'}
                  </span>
                ) : recommended ? (
                  <span className="text-[11px] font-medium text-[var(--accent)]">Рекомендуємо</span>
                ) : null}
              </div>
              <p className="mt-1 text-[13px] text-[var(--muted)]">{plan.tagline}</p>
              <p className="mt-4">
                <span className="text-2xl font-bold tracking-[-0.02em] tabular-nums text-[var(--text)]">
                  {plan.priceMonthly === 0 ? '0 ₴' : `${plan.priceMonthly.toLocaleString('uk-UA')} ₴`}
                </span>
                <span className="text-[13px] text-[var(--muted)]"> / місяць</span>
              </p>
              <ul className="mt-4 space-y-2 flex-1">
                {plan.features.map((f) => (
                  <li key={f} className="flex items-start gap-2 text-[13px] text-[var(--text-2)] dark:text-[var(--text)]">
                    <Check className="w-4 h-4 mt-px shrink-0 text-[var(--muted-2)]" aria-hidden="true" />
                    {f}
                  </li>
                ))}
              </ul>

              <div className="mt-5">
                {current ? (
                  <p className="text-[12px] text-[var(--muted-2)]">
                    {plan.id === 'free' ? 'Безкоштовно назавжди' : sub.status === 'trial' ? 'Пробний період активний' : 'Поточний план'}
                  </p>
                ) : plan.id === 'free' ? (
                  <button
                    type="button"
                    onClick={() => setPendingCancel(true)}
                    disabled={busyPlan !== null || isGroupMember}
                    className="w-full macpaw-btn-secondary py-2.5 text-[13px] font-semibold rounded-full cursor-pointer disabled:opacity-50"
                  >
                    Перейти на Базовий
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void changePlan(plan.id)}
                    disabled={busyPlan !== null || isGroupMember}
                    className={`w-full py-2.5 text-[13px] font-semibold rounded-full cursor-pointer disabled:opacity-50 ${
                      recommended ? 'macpaw-btn-primary' : 'macpaw-btn-secondary'
                    }`}
                  >
                    {busyPlan === plan.id
                      ? 'Змінюємо…'
                      : !sub.trialUsed
                        ? `${TRIAL_DAYS} днів безкоштовно`
                        : `Перейти на ${plan.name}`}
                  </button>
                )}
                {paymentNote === plan.id && (
                  <p role="status" className="mt-2 text-[12px] leading-relaxed text-[var(--muted)]">
                    Пробний період уже використано, а онлайн-оплату ще підключаємо. Ваші дані збережуться — ми повідомимо,
                    щойно оплата запрацює.
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {isGroupMember && (
        <p className="mt-3 text-[12px] text-[var(--muted)]">
          Ви користуєтесь тарифом групи «{user.group?.name}» як її учасник. Тариф, учасників і оплату змінює адміністратор групи.
        </p>
      )}
      {pendingCancel && (
        <div role="alertdialog" aria-label="Підтвердження зміни тарифу" className="mt-4 rounded-2xl border border-[var(--card-border)] bg-[var(--fill-1)] p-4">
          <h3 className="text-[14px] font-semibold text-[var(--text)]">Перейти на Базовий план?</h3>
          <p className="mt-1 text-[13px] leading-relaxed text-[var(--muted)]">
            {isGroupAdmin
              ? 'Тариф «Команда» завершиться для всіх учасників групи. Спільний реєстр і підписки збережуться, але стануть недоступні, доки тариф не буде відновлено.'
              : 'Моніторинг, експорт, повна історія та персональний реєстр стануть недоступні. Ваші дані збережуться.'}{' '}
            Пробний період після цього повторно ввімкнути не можна.
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => void changePlan('free')}
              disabled={busyPlan !== null}
              className="macpaw-btn-primary px-4 py-2 text-[13px] font-semibold rounded-full cursor-pointer disabled:opacity-60"
            >
              {busyPlan === 'free' ? 'Змінюємо…' : 'Підтвердити'}
            </button>
            <button
              type="button"
              onClick={() => setPendingCancel(false)}
              className="macpaw-btn-secondary px-4 py-2 text-[13px] font-semibold rounded-full cursor-pointer"
            >
              Залишити поточний
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 text-[13px] text-[var(--badge-high-text)]">
          {error}
        </p>
      )}
    </Section>
  );
}

/* ---------- Security ---------- */

function SecuritySection({ onLogout }: { onLogout: () => void }) {
  const uid = useId();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setOk(null);
    if (!current || !next) return setError('Заповніть обидва поля');
    setBusy(true);
    try {
      await accountRequest('/api/account/password', 'POST', { currentPassword: current, newPassword: next });
      setCurrent('');
      setNext('');
      setOk('Пароль змінено. Інші пристрої вийшли з акаунта.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Безпека">
      <form onSubmit={submit} className="grid sm:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <label htmlFor={`${uid}-cur`} className="text-[13px] font-medium text-[var(--text)]">
            Поточний пароль
          </label>
          <input
            id={`${uid}-cur`}
            type="password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            autoComplete="current-password"
            className={inputClass}
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`${uid}-new`} className="text-[13px] font-medium text-[var(--text)]">
            Новий пароль
          </label>
          <input
            id={`${uid}-new`}
            type="password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            autoComplete="new-password"
            placeholder="8+ символів, літери й цифри"
            className={inputClass}
          />
        </div>
        <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <button
              type="submit"
              disabled={busy}
              className="macpaw-btn-secondary px-5 py-2.5 text-[13px] font-semibold rounded-full cursor-pointer disabled:opacity-60"
            >
              {busy ? 'Змінюємо…' : 'Змінити пароль'}
            </button>
            <Status error={error} ok={ok} />
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Вийти з акаунта
          </button>
        </div>
      </form>
    </Section>
  );
}

/* ---------- Page ---------- */

function GroupSection({ user, onUserUpdated }: { user: UserRecord; onUserUpdated: (u: UserRecord) => void }) {
  const membership = user.group!;
  const isAdmin = membership.memberRole === 'admin';
  const [group, setGroup] = useState<GroupRecord | null>(null);
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const emailId = useId();

  useEffect(() => {
    apiFetch(API_BASE + '/api/group')
      .then((r) => r.json())
      .then((data: { group: GroupRecord | null }) => setGroup(data.group))
      .catch(() => setError('Не вдалося завантажити групу'));
  }, [membership.id]);

  const run = async (request: () => Promise<{ group: GroupRecord }>) => {
    setError(null);
    try {
      setGroup((await request()).group);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const addMember = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const result = await accountRequest<{ group: GroupRecord }>('/api/group/members', 'POST', { email });
      setEmail('');
      return result;
    });
  };

  const leaveGroup = async () => {
    setError(null);
    try {
      await accountRequest('/api/group/membership', 'DELETE');
      const { user: refreshed } = await apiFetch(API_BASE + '/api/account').then((r) => r.json());
      onUserUpdated(refreshed as UserRecord);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Section
      title={`Група «${group?.name ?? membership.name}»`}
      description={
        isAdmin
          ? 'Ви адміністратор групи: керуєте учасниками, їхніми ролями, спільним реєстром документів і спільним моніторингом.'
          : 'Ви учасник групи: бачите спільний реєстр, сповіщення й хто що додав. Змінює їх адміністратор. Особисті документи видно лише вам.'
      }
    >
      {group && (
        <p className="mb-2 text-[12px] text-[var(--muted)]">
          Місць зайнято: {group.members.length} з {group.maxMembers} ·{' '}
          Адміністратори: {group.members.filter((m) => m.memberRole === 'admin').map((m) => m.name).join(', ')}
        </p>
      )}
      <ul className="divide-y divide-[var(--line)]">
        {group?.members.map((m) => (
          <li key={m.userId} className="flex items-center justify-between gap-3 py-2.5 text-[13px]">
            <div>
              <div className="font-medium text-[var(--text)]">
                {m.name} {m.userId === user.id && <span className="text-[var(--muted)]">(ви)</span>}
              </div>
              <div className="text-[var(--muted)]">
                {m.email} · {m.memberRole === 'admin' ? 'адміністратор' : 'учасник'}
              </div>
            </div>
            {isAdmin && m.userId !== user.id && (
              <div className="flex items-center gap-4 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    void run(() =>
                      accountRequest(`/api/group/members/${m.userId}`, 'PATCH', { memberRole: m.memberRole === 'admin' ? 'member' : 'admin' })
                    )
                  }
                  className="text-[12px] text-[var(--accent)] hover:underline cursor-pointer"
                >
                  {m.memberRole === 'admin' ? 'Зробити учасником' : 'Зробити адміністратором'}
                </button>
                <button
                  type="button"
                  onClick={() => void run(() => accountRequest(`/api/group/members/${m.userId}`, 'DELETE'))}
                  className="text-[12px] text-[var(--badge-high-text)] hover:underline cursor-pointer"
                >
                  Видалити
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {isAdmin && (
        <form onSubmit={addMember} className="mt-4 flex gap-2">
          <label htmlFor={emailId} className="sr-only">
            Пошта учасника
          </label>
          <input
            id={emailId}
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Пошта зареєстрованого колеги"
            className={inputClass}
          />
          <button type="submit" className="macpaw-btn-secondary px-4 text-[13px] font-semibold rounded-full cursor-pointer">
            Додати
          </button>
        </form>
      )}
      {!isAdmin && (
        <button type="button" onClick={() => void leaveGroup()} className="mt-4 text-[13px] text-[var(--muted)] hover:underline cursor-pointer">
          Вийти з групи
        </button>
      )}
      {error && (
        <p role="alert" className="mt-3 text-[13px] text-[var(--badge-high-text)]">
          {error}
        </p>
      )}
    </Section>
  );
}

/** Лише для оператора платформи: перемикає роль і тариф без оплати, щоб переглянути кожен варіант. */
function DeveloperSection({ user, onUpdated }: { user: UserRecord; onUpdated: (u: UserRecord) => void }) {
  const [profile, setProfile] = useState<DevProfile>({
    role: user.group?.memberRole === 'admin' ? 'admin' : 'user',
    plan: user.subscription.plan,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = async (next: DevProfile, resetTrial = false) => {
    setProfile(next);
    setError(null);
    setBusy(true);
    try {
      const { user: updated } = await accountRequest<{ user: UserRecord }>('/api/account/developer-plan', 'POST', { ...next, resetTrial });
      onUpdated(updated);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Режим розробника" description="Доступний лише оператору платформи. Роль і тариф змінюються миттєво, без оплати й пробного періоду.">
      <DevRoleSelector value={profile} onChange={(next) => void apply(next)} disabled={busy} />
      <button
        type="button"
        disabled={busy}
        onClick={() => void apply(profile, true)}
        className="mt-4 text-[13px] text-[var(--muted)] hover:underline cursor-pointer"
      >
        Скинути прапорець використаного пробного періоду
      </button>
      {error && (
        <p role="alert" className="mt-3 text-[13px] text-[var(--badge-high-text)]">
          {error}
        </p>
      )}
    </Section>
  );
}

export function AccountView({
  user,
  onUserUpdated,
  onLogout,
}: {
  user: UserRecord;
  onUserUpdated: (u: UserRecord) => void;
  onLogout: () => void;
}) {
  return (
    <div className="space-y-4 max-w-4xl">
      <PageHeader title="Кабінет"
        inset={33} description={`${user.email} · ${planStatusLabel(user)}`} />
      <SubscriptionSection user={user} onUpdated={onUserUpdated} />
      {user.group && <GroupSection user={user} onUserUpdated={onUserUpdated} />}
      <ProfileSection user={user} onUpdated={onUserUpdated} />
      {user.accessRole === 'admin' && <DeveloperSection user={user} onUpdated={onUserUpdated} />}
      <SecuritySection onLogout={onLogout} />
    </div>
  );
}
