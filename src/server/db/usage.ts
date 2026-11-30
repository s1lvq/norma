import { query } from './pool.ts';

/** Скільки різних порівнянь користувач виконав у поточному календарному місяці (UTC). */
export async function countMonthlyComparisons(userId: number): Promise<number> {
  const [row] = await query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM comparison_usage
     WHERE user_id = $1 AND used_at >= date_trunc('month', NOW())`,
    [userId]
  );
  return row.n;
}

/** Чи вже рахувалася ця пара редакцій у поточному місяці (повторний запуск ліміт не з'їдає). */
export async function hasUsedEditionPairThisMonth(userId: number, oldEditionId: number, newEditionId: number): Promise<boolean> {
  const rows = await query(
    `SELECT 1 FROM comparison_usage u JOIN comparisons c ON c.id = u.comparison_id
     WHERE u.user_id = $1 AND c.old_edition_id = $2 AND c.new_edition_id = $3
       AND u.used_at >= date_trunc('month', NOW())
     LIMIT 1`,
    [userId, oldEditionId, newEditionId]
  );
  return rows.length > 0;
}

export async function recordComparisonUse(userId: number, comparisonId: number): Promise<void> {
  await query(
    `INSERT INTO comparison_usage (user_id, comparison_id) VALUES ($1, $2)
     ON CONFLICT (user_id, comparison_id) DO UPDATE SET used_at = NOW()`,
    [userId, comparisonId]
  );
}
