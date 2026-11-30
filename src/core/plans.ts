import type { PlanId } from './types.ts';

/**
 * Subscription plans shown in the account page.
 * Prices are placeholders in UAH per month — change them here.
 */
export interface PlanDefinition {
  id: PlanId;
  name: string;
  priceMonthly: number;
  tagline: string;
  features: string[];
}

export const TRIAL_DAYS = 7;
export const FREE_MONTHLY_COMPARISONS = 5;
export const MAX_GROUP_MEMBERS = 10;

const PLAN_RANK: Record<PlanId, number> = { free: 0, pro: 1, team: 2 };

export function planAtLeast(plan: PlanId, minimum: PlanId): boolean {
  return PLAN_RANK[plan] >= PLAN_RANK[minimum];
}

export const PLANS: PlanDefinition[] = [
  {
    id: 'free',
    name: 'Базовий',
    priceMonthly: 0,
    tagline: 'Щоб спробувати Norma',
    features: [`${FREE_MONTHLY_COMPARISONS} порівнянь на місяць`, 'Огляд змін і обґрунтування', 'Історія — останні 5 порівнянь'],
  },
  {
    id: 'pro',
    name: 'Pro',
    priceMonthly: 490,
    tagline: 'Для юриста чи комплаєнс-офіцера',
    features: [
      'Необмежені порівняння та повна історія',
      'Моніторинг нових редакцій і сповіщення',
      'Особистий реєстр внутрішніх документів',
      'Експорт у HTML, CSV, JSON',
    ],
  },
  {
    id: 'team',
    name: 'Команда',
    priceMonthly: 1490,
    tagline: 'Для юридичного відділу',
    features: ['Усе з Pro', `До ${MAX_GROUP_MEMBERS} учасників`, 'Спільний реєстр документів і моніторинг', 'Адміністратор групи керує учасниками'],
  },
];

export function planName(id: PlanId): string {
  return PLANS.find((p) => p.id === id)?.name ?? 'Базовий';
}
