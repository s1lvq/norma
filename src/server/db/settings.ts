import { DEFAULT_DICTIONARIES, DEFAULT_METHOD_PARAMS } from '../../core/morphology.ts';
import type { DictionaryConfig, MethodParams } from '../../core/types.ts';
import { inTransaction, query } from './pool.ts';

type TermCategory = 'obligation' | 'right' | 'prohibition' | 'condition' | 'unit';

interface MethodParamsRow {
  wt: number;
  wl: number;
  wp: number;
  theta: number;
  theta_m: number;
  delta: number;
  dict_version: string;
}

const TERM_CATEGORIES: TermCategory[] = ['obligation', 'right', 'prohibition', 'condition', 'unit'];

function termsOf(rows: Array<{ category: string; term: string }>, category: TermCategory): string[] {
  return rows.filter((r) => r.category === category).map((r) => r.term);
}

function flattenTerms(dictionaries: DictionaryConfig): Record<TermCategory, string[]> {
  return {
    obligation: dictionaries.modality.obligation,
    right: dictionaries.modality.right,
    prohibition: dictionaries.modality.prohibition,
    condition: dictionaries.conditions,
    unit: dictionaries.units,
  };
}

export async function getMethodConfig(): Promise<{ params: MethodParams; dictionaries: DictionaryConfig }> {
  const [[paramsRow], terms, weights] = await Promise.all([
    query<MethodParamsRow>('SELECT * FROM method_params'),
    query<{ category: string; term: string }>('SELECT category, term FROM dictionary_terms ORDER BY category, position'),
    query<{ content_type: string; weight: number }>('SELECT content_type, weight FROM significance_weights'),
  ]);

  const params: MethodParams = paramsRow
    ? {
        wt: paramsRow.wt,
        wl: paramsRow.wl,
        wp: paramsRow.wp,
        theta: paramsRow.theta,
        theta_m: paramsRow.theta_m,
        delta: paramsRow.delta,
        dict_version: paramsRow.dict_version,
      }
    : DEFAULT_METHOD_PARAMS;

  if (terms.length === 0 || weights.length === 0) {
    return { params, dictionaries: DEFAULT_DICTIONARIES };
  }
  return {
    params,
    dictionaries: {
      modality: {
        obligation: termsOf(terms, 'obligation'),
        right: termsOf(terms, 'right'),
        prohibition: termsOf(terms, 'prohibition'),
      },
      conditions: termsOf(terms, 'condition'),
      units: termsOf(terms, 'unit'),
      weights: Object.fromEntries(weights.map((w) => [w.content_type, w.weight])),
    },
  };
}

export async function saveMethodConfig(params: MethodParams, dictionaries: DictionaryConfig): Promise<void> {
  const termsByCategory = flattenTerms(dictionaries);
  await inTransaction(async (client) => {
    await query(
      `INSERT INTO method_params (id, wt, wl, wp, theta, theta_m, delta, dict_version)
       VALUES (1, $1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO UPDATE SET
         wt = EXCLUDED.wt, wl = EXCLUDED.wl, wp = EXCLUDED.wp, theta = EXCLUDED.theta,
         theta_m = EXCLUDED.theta_m, delta = EXCLUDED.delta, dict_version = EXCLUDED.dict_version`,
      [params.wt, params.wl, params.wp, params.theta, params.theta_m, params.delta, params.dict_version],
      client
    );

    await query('DELETE FROM dictionary_terms', [], client);
    for (const category of TERM_CATEGORIES) {
      const unique = [...new Set(termsByCategory[category])];
      if (unique.length === 0) continue;
      await query(
        `INSERT INTO dictionary_terms (category, position, term)
         SELECT $1, ord - 1, term FROM unnest($2::text[]) WITH ORDINALITY AS t(term, ord)`,
        [category, unique],
        client
      );
    }

    await query('DELETE FROM significance_weights', [], client);
    const entries = Object.entries(dictionaries.weights);
    if (entries.length > 0) {
      await query(
        `INSERT INTO significance_weights (content_type, weight)
         SELECT * FROM unnest($1::text[], $2::float8[])`,
        [entries.map(([k]) => k), entries.map(([, v]) => v)],
        client
      );
    }
  });
}
