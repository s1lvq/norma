import { Lock } from 'lucide-react';
import { PageHeader } from './PageHeader.tsx';

interface PlanGateProps {
  title: string;
  /** Що відкриється після переходу на тариф. */
  benefit: string;
  signedIn: boolean;
  onOpenAccount: () => void;
  onLogin: () => void;
}

/** Замість розділу, недоступного на поточному тарифі. */
export function PlanGate({ title, benefit, signedIn, onOpenAccount, onLogin }: PlanGateProps) {
  return (
    <div className="macpaw-card px-6 py-12 text-center max-w-xl">
      <PageHeader title={title} />
      <Lock className="mx-auto w-6 h-6 text-[var(--muted)]" aria-hidden="true" />
      <h2 className="mt-3 text-[15px] font-semibold">Розділ доступний з тарифу Pro</h2>
      <p className="mt-1 text-sm text-[var(--muted)]">{benefit}</p>
      <button
        type="button"
        onClick={signedIn ? onOpenAccount : onLogin}
        className="mt-5 macpaw-btn-primary px-5 py-2.5 text-[13px] font-semibold rounded-full cursor-pointer"
      >
        {signedIn ? 'Обрати тариф' : 'Увійти'}
      </button>
    </div>
  );
}
