import type { DictionaryConfig, MethodParams } from './types.ts';

const WEIGHT_SUM_TOLERANCE = 1e-9;

const UNIT_INTERVAL_FIELDS = ['wt', 'wl', 'wp', 'theta', 'theta_m', 'delta'] as const;

/**
 * Перевіряє умови коректності параметрів методу:
 *   w_t, w_l, w_p, θ, θ_m, δ ∈ [0, 1]   та   w_t + w_l + w_p = 1.
 * Остання умова гарантує, що зважена подібність sim(u, v) ∈ [0, 1].
 * @throws Error із описом першого порушення.
 */
export function validateMethodParams(params: MethodParams): void {
  for (const field of UNIT_INTERVAL_FIELDS) {
    const value = params[field];
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      throw new Error(`Параметр ${field} має належати відрізку [0, 1], отримано ${value}`);
    }
  }
  const weightSum = params.wt + params.wl + params.wp;
  if (Math.abs(weightSum - 1) > WEIGHT_SUM_TOLERANCE) {
    throw new Error(`Ваги wt + wl + wp мають дорівнювати 1, отримано ${weightSum}`);
  }
}

function assertStringList(value: unknown, name: string): void {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || item.trim() === '')) {
    throw new Error(`Словник ${name} має бути списком непорожніх рядків`);
  }
}

/** Перевіряє структуру словників: списки маркерів і ваги типів змін у відрізку [0, 1]. */
export function validateDictionaries(dictionaries: DictionaryConfig): void {
  if (typeof dictionaries !== 'object' || dictionaries === null || typeof dictionaries.modality !== 'object' || dictionaries.modality === null) {
    throw new Error('Словники мають містити розділ modality');
  }
  assertStringList(dictionaries.modality.obligation, 'modality.obligation');
  assertStringList(dictionaries.modality.right, 'modality.right');
  assertStringList(dictionaries.modality.prohibition, 'modality.prohibition');
  assertStringList(dictionaries.conditions, 'conditions');
  assertStringList(dictionaries.units, 'units');

  const weights = dictionaries.weights;
  if (typeof weights !== 'object' || weights === null || Array.isArray(weights)) {
    throw new Error('Словники мають містити ваги weights');
  }
  for (const [contentType, weight] of Object.entries(weights)) {
    if (typeof weight !== 'number' || !Number.isFinite(weight) || weight < 0 || weight > 1) {
      throw new Error(`Вага «${contentType}» має належати відрізку [0, 1]`);
    }
  }
}
