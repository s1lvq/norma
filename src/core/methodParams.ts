import type { MethodParams } from './types.ts';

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
