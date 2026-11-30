import type { PlanId } from '../core/types.ts';

export type DevRole = 'user' | 'admin';

export interface DevProfile {
  role: DevRole;
  plan: PlanId;
}

const ROLES: Array<{ id: DevRole; label: string; hint: string }> = [
  { id: 'user', label: 'Авторизований користувач', hint: 'Соло-користувач або учасник групи' },
  { id: 'admin', label: 'Адміністратор групи', hint: 'Опція для компаній, лише тариф «Команда»' },
];

const PLAN_OPTIONS: Array<{ id: PlanId; label: string }> = [
  { id: 'free', label: 'Базовий' },
  { id: 'pro', label: 'Pro' },
  { id: 'team', label: 'Команда' },
];

function Choice({ active, disabled, onClick, children }: { active: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`px-3.5 py-2 text-[13px] font-semibold rounded-full cursor-pointer disabled:opacity-40 disabled:cursor-default ${
        active ? 'macpaw-btn-primary' : 'macpaw-btn-secondary'
      }`}
    >
      {children}
    </button>
  );
}

/** Вибір ролі та тарифу: це незалежні осі, але адміністратор групи можливий лише на тарифі «Команда». */
export function DevRoleSelector({ value, onChange, disabled }: { value: DevProfile; onChange: (next: DevProfile) => void; disabled?: boolean }) {
  return (
    <div className="space-y-4">
      <fieldset>
        <legend className="text-[12px] font-medium text-[var(--muted)]">Роль</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {ROLES.map((role) => (
            <Choice
              key={role.id}
              active={value.role === role.id}
              disabled={disabled}
              onClick={() => onChange({ role: role.id, plan: role.id === 'admin' ? 'team' : value.plan })}
            >
              {role.label}
            </Choice>
          ))}
        </div>
        <p className="mt-1.5 text-[12px] text-[var(--muted)]">{ROLES.find((r) => r.id === value.role)?.hint}</p>
      </fieldset>
      <fieldset>
        <legend className="text-[12px] font-medium text-[var(--muted)]">Тариф</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {PLAN_OPTIONS.map((plan) => (
            <Choice
              key={plan.id}
              active={value.plan === plan.id}
              disabled={disabled || (value.role === 'admin' && plan.id !== 'team')}
              onClick={() => onChange({ ...value, plan: plan.id })}
            >
              {plan.label}
            </Choice>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
