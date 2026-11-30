import { API_BASE, apiFetch } from '../utils/apiBase.ts';
import { useCallback, useId, useState, type FormEvent, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, ArrowRight, Check, Eye, EyeOff, MailCheck, Moon, ShieldCheck, Sun } from 'lucide-react';
import type { UserRecord } from '../core/types.ts';
import { DevModePanel } from './DevModePanel.tsx';
import { NormaMark, NormaWordmark } from './NormaLogo.tsx';
import { LegalModal, type LegalDoc } from './LegalModal.tsx';
import { celebrate } from './EasterEggs.tsx';

type AuthView = 'login' | 'register' | 'forgot' | 'reset';

interface AuthScreenProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onAuthenticated: (user: UserRecord, token: string) => void;
  initialMode?: 'login' | 'register';
  /** Token from a password-reset email link; opens the "new password" view. */
  resetToken?: string | null;
  onResetHandled?: () => void;
}

// Temporary: the bare login "test" is accepted alongside real addresses.
const EMAIL_RE = /^(?:test|[^\s@]+@[^\s@]+\.[^\s@]+)$/i;

const PASSWORD_RULES: Array<{ id: string; label: string; test: (p: string) => boolean }> = [
  { id: 'len', label: 'Щонайменше 8 символів', test: (p) => p.length >= 8 },
  { id: 'letter', label: 'Літери', test: (p) => /[A-Za-zА-Яа-яІіЇїЄєҐґ]/.test(p) },
  { id: 'digit', label: 'Цифри', test: (p) => /\d/.test(p) },
];

function passwordIsValid(p: string): boolean {
  return p.length <= 128 && PASSWORD_RULES.every((r) => r.test(p));
}

async function postJson<T>(path: string, body: unknown): Promise<{ ok: boolean; data: T & { error?: string } }> {
  const res = await apiFetch(API_BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let data: T & { error?: string };
  try {
    data = await res.json();
  } catch {
    data = { error: res.status === 429 ? 'Забагато спроб. Спробуйте пізніше.' : 'Сервер повернув некоректну відповідь' } as T & {
      error?: string;
    };
  }
  return { ok: res.ok, data };
}

const NETWORK_ERROR =
  'Не вдалося зв’язатися із сервером. Перевірте з’єднання — якщо сервер щойно «прокидається», спробуйте ще раз за хвилину.';

/* ---------- Small building blocks ---------- */

function Field({
  label,
  hint,
  aside,
  children,
  htmlFor,
}: {
  label: string;
  hint?: string;
  aside?: ReactNode;
  children: ReactNode;
  htmlFor: string;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={htmlFor} className="text-[13px] font-medium text-[var(--text-2)] dark:text-[var(--text)]">
          {label}
          {hint && <span className="ml-1 font-normal text-[var(--muted-2)]">{hint}</span>}
        </label>
        {aside}
      </div>
      {children}
    </div>
  );
}

const inputClass = 'w-full text-sm macpaw-input px-3.5 py-3';

function PasswordInput({
  id,
  value,
  onChange,
  autoComplete,
  placeholder,
  invalid,
  describedBy,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: 'current-password' | 'new-password';
  placeholder?: string;
  invalid?: boolean;
  describedBy?: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input
        id={id}
        type={visible ? 'text' : 'password'}
        required
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        placeholder={placeholder}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        maxLength={128}
        className={`${inputClass} pr-11`}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'Приховати пароль' : 'Показати пароль'}
        aria-pressed={visible}
        className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center rounded-lg text-[var(--muted-2)] hover:text-[var(--text)] hover:bg-[var(--fill-2)] transition-colors cursor-pointer"
      >
        {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
      </button>
    </div>
  );
}

function PasswordChecklist({ password, id }: { password: string; id: string }) {
  return (
    <ul id={id} className="flex flex-wrap gap-x-4 gap-y-1 pt-0.5" aria-label="Вимоги до пароля">
      {PASSWORD_RULES.map((rule) => {
        const ok = rule.test(password);
        return (
          <li
            key={rule.id}
            className={`inline-flex items-center gap-1.5 text-xs transition-colors ${
              ok ? 'text-[var(--badge-clean-text)]' : 'text-[var(--muted-2)]'
            }`}
          >
            <span
              className={`w-3.5 h-3.5 rounded-full inline-flex items-center justify-center transition-colors ${
                ok ? 'bg-[var(--badge-clean-bg)]' : 'bg-[var(--fill-2)]'
              }`}
            >
              {ok && <Check className="w-2.5 h-2.5" strokeWidth={3} />}
            </span>
            {rule.label}
            <span className="sr-only">{ok ? ' — виконано' : ' — не виконано'}</span>
          </li>
        );
      })}
    </ul>
  );
}

function ErrorBox({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="text-[13px] bg-[var(--badge-high-bg)] text-[var(--badge-high-text)] rounded-xl px-3.5 py-2.5 font-medium leading-snug"
    >
      {message}
    </div>
  );
}

function SubmitButton({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <button
      type="submit"
      disabled={busy}
      aria-busy={busy}
      className="w-full py-3 px-4 text-sm font-semibold macpaw-btn-primary rounded-full inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-wait"
    >
      {busy ? (
        <>
          <span className="w-4 h-4 rounded-full border-2 border-current border-t-transparent animate-spin" aria-hidden="true" />
          <span>Зачекайте…</span>
        </>
      ) : (
        <>
          <span>{children}</span>
          <ArrowRight className="w-4 h-4" />
        </>
      )}
    </button>
  );
}

function TextLink({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="font-semibold text-[var(--accent)] hover:underline underline-offset-4 cursor-pointer"
    >
      {children}
    </button>
  );
}

/* ---------- Views ---------- */

function LoginView({
  onAuthenticated,
  onForgot,
  onRegister,
  notice,
}: {
  onAuthenticated: AuthScreenProps['onAuthenticated'];
  onForgot: (email: string) => void;
  onRegister: () => void;
  notice: string | null;
}) {
  const uid = useId();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!EMAIL_RE.test(email.trim())) {
      setError('Вкажіть коректну електронну пошту');
      return;
    }
    setBusy(true);
    try {
      const { ok, data } = await postJson<{ user: UserRecord; token: string }>('/api/auth/login', {
        email: email.trim(),
        password,
      });
      if (!ok) {
        setError(data.error || 'Не вдалося увійти');
        return;
      }
      onAuthenticated(data.user, data.token);
    } catch {
      setError(NETWORK_ERROR);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      {notice && (
        <div
          role="status"
          className="text-[13px] bg-[var(--badge-clean-bg)] text-[var(--badge-clean-text)] rounded-xl px-3.5 py-2.5 font-medium leading-snug"
        >
          {notice}
        </div>
      )}
      <Field label="Електронна пошта" htmlFor={`${uid}-email`}>
        <input
          id={`${uid}-email`}
          type="text"
          required
          autoFocus
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          inputMode="email"
          placeholder="name@company.ua"
          maxLength={254}
          className={inputClass}
        />
      </Field>
      <Field
        label="Пароль"
        htmlFor={`${uid}-password`}
      >
        <PasswordInput
          id={`${uid}-password`}
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          placeholder="Ваш пароль"
        />
      </Field>
      <ErrorBox message={error} />
      <SubmitButton busy={busy}>Увійти</SubmitButton>
      <div className="pt-1 flex flex-col items-center gap-2.5 text-[13px]">
        <button
          type="button"
          onClick={() => onForgot(email.trim())}
          className="font-medium text-[var(--muted)] hover:text-[var(--text)] transition-colors cursor-pointer"
        >
          Забули пароль?
        </button>
        <p className="text-[var(--muted)]">
          Немає акаунта? <TextLink onClick={onRegister}>Зареєструватися</TextLink>
        </p>
      </div>
    </form>
  );
}

function RegisterView({
  onAuthenticated,
  onLogin,
  onOpenLegal,
}: {
  onAuthenticated: AuthScreenProps['onAuthenticated'];
  onLogin: () => void;
  onOpenLegal: (doc: LegalDoc) => void;
}) {
  const uid = useId();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [role, setRole] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!firstName.trim()) return setError('Вкажіть ім’я');
    if (!lastName.trim()) return setError('Вкажіть прізвище');
    if (!EMAIL_RE.test(email.trim())) return setError('Вкажіть коректну електронну пошту');
    if (!passwordIsValid(password)) return setError('Пароль не відповідає вимогам нижче');
    if (!agreed) return setError('Щоб продовжити, погодьтеся з умовами використання та політикою конфіденційності');

    setBusy(true);
    try {
      const { ok, data } = await postJson<{ user: UserRecord; token: string }>('/api/auth/register', {
        name: `${firstName.trim()} ${lastName.trim()}`,
        email: email.trim(),
        password,
        role: role.trim() || undefined,
      });
      if (!ok) {
        setError(data.error || 'Не вдалося створити акаунт');
        return;
      }
      onAuthenticated(data.user, data.token);
    } catch {
      setError(NETWORK_ERROR);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-3">
        <Field label="Ім’я" htmlFor={`${uid}-first`}>
          <input
            id={`${uid}-first`}
            type="text"
            required
            autoFocus
            value={firstName}
            onChange={(e) => setFirstName(e.target.value)}
            autoComplete="given-name"
            placeholder="Олена"
            maxLength={60}
            className={inputClass}
          />
        </Field>
        <Field label="Прізвище" htmlFor={`${uid}-last`}>
          <input
            id={`${uid}-last`}
            type="text"
            required
            value={lastName}
            onChange={(e) => setLastName(e.target.value)}
            autoComplete="family-name"
            placeholder="Коваль"
            maxLength={60}
            className={inputClass}
          />
        </Field>
      </div>
      <Field label="Робоча пошта" htmlFor={`${uid}-email`}>
        <input
          id={`${uid}-email`}
          type="text"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          inputMode="email"
          placeholder="name@company.ua"
          maxLength={254}
          className={inputClass}
        />
      </Field>
      <Field label="Посада" hint="(необов’язково)" htmlFor={`${uid}-role`}>
        <input
          id={`${uid}-role`}
          type="text"
          value={role}
          onChange={(e) => setRole(e.target.value)}
          autoComplete="organization-title"
          placeholder="Юрист-комплаєнс"
          maxLength={120}
          className={inputClass}
        />
      </Field>
      <Field label="Пароль" htmlFor={`${uid}-password`}>
        <PasswordInput
          id={`${uid}-password`}
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          placeholder="Придумайте пароль"
          describedBy={`${uid}-rules`}
        />
        <PasswordChecklist password={password} id={`${uid}-rules`} />
      </Field>

      <label className="flex items-start gap-2.5 text-[13px] text-[var(--muted)] leading-snug cursor-pointer select-none">
        <input
          type="checkbox"
          checked={agreed}
          onChange={(e) => setAgreed(e.target.checked)}
          aria-label="Погоджуюся з Умовами використання та Політикою конфіденційності"
          className="mt-0.5 w-4 h-4 shrink-0 rounded accent-[var(--accent)] cursor-pointer"
        />
        <span>
          Я погоджуюся з{' '}
          <button
            type="button"
            onClick={() => onOpenLegal('terms')}
            className="text-[var(--accent)] font-medium hover:underline underline-offset-4 cursor-pointer"
          >
            Умовами використання
          </button>{' '}
          та{' '}
          <button
            type="button"
            onClick={() => onOpenLegal('privacy')}
            className="text-[var(--accent)] font-medium hover:underline underline-offset-4 cursor-pointer"
          >
            Політикою конфіденційності
          </button>
        </span>
      </label>

      <ErrorBox message={error} />
      <SubmitButton busy={busy}>Створити акаунт</SubmitButton>
      <p className="text-center text-[13px] text-[var(--muted)] pt-1">
        Вже маєте акаунт? <TextLink onClick={onLogin}>Увійти</TextLink>
      </p>
    </form>
  );
}

function ForgotView({ initialEmail, onBack }: { initialEmail: string; onBack: () => void }) {
  const uid = useId();
  const [email, setEmail] = useState(initialEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!EMAIL_RE.test(email.trim())) {
      setError('Вкажіть коректну електронну пошту');
      return;
    }
    setBusy(true);
    try {
      const { ok, data } = await postJson<{ ok: boolean }>('/api/auth/forgot-password', { email: email.trim() });
      if (!ok) {
        setError(data.error || 'Не вдалося надіслати лист');
        return;
      }
      setSentTo(email.trim());
    } catch {
      setError(NETWORK_ERROR);
    } finally {
      setBusy(false);
    }
  };

  if (sentTo) {
    return (
      <div className="space-y-5 text-center">
        <div className="mx-auto w-12 h-12 rounded-full bg-[var(--badge-clean-bg)] text-[var(--badge-clean-text)] inline-flex items-center justify-center">
          <MailCheck className="w-6 h-6" />
        </div>
        <p className="text-sm text-[var(--muted)] leading-relaxed">
          Якщо акаунт із поштою <span className="font-semibold text-[var(--text)] break-all">{sentTo}</span> існує,
          ми надіслали на неї лист із посиланням для скидання пароля. Посилання діє 30 хвилин.
        </p>
        <p className="text-xs text-[var(--muted-2)] leading-relaxed">
          Не бачите листа? Перевірте папку «Спам» або{' '}
          <button
            type="button"
            onClick={() => setSentTo(null)}
            className="text-[var(--accent)] font-medium hover:underline underline-offset-4 cursor-pointer"
          >
            надішліть ще раз
          </button>
          .
        </p>
        <BackToLogin onBack={onBack} />
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Field label="Електронна пошта" htmlFor={`${uid}-email`}>
        <input
          id={`${uid}-email`}
          type="text"
          required
          autoFocus
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          inputMode="email"
          placeholder="name@company.ua"
          maxLength={254}
          className={inputClass}
        />
      </Field>
      <ErrorBox message={error} />
      <SubmitButton busy={busy}>Надіслати посилання</SubmitButton>
      <BackToLogin onBack={onBack} />
    </form>
  );
}

function ResetView({ token, onDone }: { token: string; onDone: (notice: string) => void }) {
  const uid = useId();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mismatch = confirm.length > 0 && confirm !== password;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!passwordIsValid(password)) return setError('Пароль не відповідає вимогам нижче');
    if (password !== confirm) return setError('Паролі не збігаються');
    setBusy(true);
    try {
      const { ok, data } = await postJson<{ ok: boolean }>('/api/auth/reset-password', { token, password });
      if (!ok) {
        setError(data.error || 'Не вдалося змінити пароль');
        return;
      }
      onDone('Пароль змінено. Увійдіть з новим паролем.');
    } catch {
      setError(NETWORK_ERROR);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Field label="Новий пароль" htmlFor={`${uid}-password`}>
        <PasswordInput
          id={`${uid}-password`}
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          placeholder="Придумайте пароль"
          describedBy={`${uid}-rules`}
        />
        <PasswordChecklist password={password} id={`${uid}-rules`} />
      </Field>
      <Field label="Повторіть пароль" htmlFor={`${uid}-confirm`}>
        <PasswordInput
          id={`${uid}-confirm`}
          value={confirm}
          onChange={setConfirm}
          autoComplete="new-password"
          placeholder="Ще раз новий пароль"
          invalid={mismatch}
        />
        {mismatch && <p className="text-xs text-[var(--badge-high-text)]">Паролі не збігаються</p>}
      </Field>
      <div className="flex items-start gap-2 text-xs text-[var(--muted)] leading-snug">
        <ShieldCheck className="w-4 h-4 shrink-0 text-[var(--muted-2)]" />
        <span>Після зміни пароля ми завершимо всі активні сесії на інших пристроях.</span>
      </div>
      <ErrorBox message={error} />
      <SubmitButton busy={busy}>Зберегти пароль</SubmitButton>
    </form>
  );
}

function BackToLogin({ onBack }: { onBack: () => void }) {
  return (
    <button
      type="button"
      onClick={onBack}
      className="w-full inline-flex items-center justify-center gap-1.5 text-[13px] font-medium text-[var(--muted)] hover:text-[var(--text)] transition-colors cursor-pointer pt-1"
    >
      <ArrowLeft className="w-3.5 h-3.5" />
      Повернутися до входу
    </button>
  );
}

const HEADINGS: Record<AuthView, { title: string; subtitle: string }> = {
  login: { title: 'Привіт!', subtitle: 'Розпочнімо роботу з юридичними документами.' },
  register: {
    title: 'Створіть акаунт',
    subtitle: 'Зберігайте історію порівнянь і тримайте внутрішні документи в актуальному стані.',
  },
  forgot: { title: 'Забули пароль?', subtitle: 'Вкажіть пошту акаунта — ми надішлемо посилання для скидання.' },
  reset: { title: 'Новий пароль', subtitle: 'Придумайте надійний пароль для свого акаунта.' },
};

// Easter egg: five quick clicks on the logo.
function LogoEgg() {
  const [clicks, setClicks] = useState<number[]>([]);
  const [stamp, setStamp] = useState(0);
  const onClick = () => {
    const now = Date.now();
    const recent = [...clicks.filter((t) => now - t < 2000), now];
    if (recent.length >= 5) {
      setClicks([]);
      setStamp((n) => n + 1);
      celebrate('Кожен, хто п’ять разів натиснув на логотип, має невід’ємне право на каву.', '§ 0 Кодексу Norma');
    } else {
      setClicks(recent);
    }
  };
  return (
    <motion.button
      type="button"
      onClick={onClick}
      aria-label="Norma"
      tabIndex={-1}
      key={stamp}
      initial={stamp ? { scale: 1.25, rotate: -14 } : false}
      animate={{ scale: 1, rotate: 0 }}
      whileTap={{ scale: 0.92 }}
      transition={{ type: 'spring', stiffness: 500, damping: 14 }}
      className="mb-5 cursor-default rounded-[16px] focus:outline-none"
    >
      <NormaMark size={56} />
    </motion.button>
  );
}

/* ---------- Screen ---------- */

export function AuthScreen({
  theme,
  onToggleTheme,
  onAuthenticated,
  initialMode = 'login',
  resetToken,
  onResetHandled,
}: AuthScreenProps) {
  const [view, setView] = useState<AuthView>(resetToken ? 'reset' : initialMode);
  const [forgotEmail, setForgotEmail] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [legal, setLegal] = useState<LegalDoc | null>(null);
  const closeLegal = useCallback(() => setLegal(null), []);

  const go = (next: AuthView) => {
    setNotice(null);
    setView(next);
  };

  const heading = HEADINGS[view];
  const showDevMode = view === 'login' || view === 'register';

  return (
    <div className="min-h-screen bg-[var(--canvas)] text-[var(--text)] flex flex-col relative isolate">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10"
        style={{ background: 'var(--bg-ambient)' }}
      />

      <header className="h-16 px-5 sm:px-8 flex items-center justify-between">
        <NormaWordmark size={28} />
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Увімкнути світлу тему' : 'Увімкнути темну тему'}
          className="macpaw-btn-secondary w-9 h-9 rounded-full inline-flex items-center justify-center cursor-pointer"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </header>

      <main className="flex-1 flex items-start sm:items-center justify-center px-4 pt-6 pb-10 sm:py-10">
        <div className={`w-full ${view === 'register' ? 'max-w-[600px]' : 'max-w-[480px]'}`}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={view}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
            >
              <div className="macpaw-card px-6 py-8 sm:px-9 sm:py-10">
                <div className="flex flex-col items-center text-center mb-8">
                  <LogoEgg />
                  <h1 className="text-[28px] leading-tight font-bold tracking-[-0.025em]">{heading.title}</h1>
                  <p className="mt-2 text-sm text-[var(--muted)] leading-relaxed text-balance">{heading.subtitle}</p>
                </div>

                {view === 'login' && (
                  <LoginView
                    onAuthenticated={onAuthenticated}
                    onForgot={(email) => {
                      setForgotEmail(email);
                      go('forgot');
                    }}
                    onRegister={() => go('register')}
                    notice={notice}
                  />
                )}
                {view === 'register' && (
                  <RegisterView onAuthenticated={onAuthenticated} onLogin={() => go('login')} onOpenLegal={setLegal} />
                )}
                {view === 'forgot' && <ForgotView initialEmail={forgotEmail} onBack={() => go('login')} />}
                {view === 'reset' && resetToken && (
                  <ResetView
                    token={resetToken}
                    onDone={(message) => {
                      onResetHandled?.();
                      setView('login');
                      setNotice(message);
                    }}
                  />
                )}
              </div>

              {showDevMode && <DevModePanel onAuthenticated={onAuthenticated} />}
            </motion.div>
          </AnimatePresence>
        </div>
      </main>

      <footer className="px-5 sm:px-8 py-6 border-t border-[var(--line)]">
        <div className="max-w-5xl mx-auto flex flex-col-reverse sm:flex-row items-center justify-between gap-3 text-xs text-[var(--muted-2)]">
          <span>Norma © 2026</span>
          <nav aria-label="Правова інформація" className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => setLegal('privacy')}
              className="hover:text-[var(--text)] transition-colors cursor-pointer"
            >
              Політика конфіденційності
            </button>
            <button
              type="button"
              onClick={() => setLegal('terms')}
              className="hover:text-[var(--text)] transition-colors cursor-pointer"
            >
              Умови використання
            </button>
          </nav>
        </div>
      </footer>

      <LegalModal doc={legal} onClose={closeLegal} />
    </div>
  );
}
