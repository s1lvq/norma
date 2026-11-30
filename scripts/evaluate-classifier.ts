/**
 * Offline evaluation of the change classifier on real acts from data.rada.gov.ua.
 *
 *   npx tsx scripts/evaluate-classifier.ts            # default set of acts
 *   npx tsx scripts/evaluate-classifier.ts 2297-17    # only these acts
 *
 * Runs the same pipeline as the app (parse → match → classify) but never touches the database.
 * Downloaded editions are cached in .eval-cache/ so re-runs are fast and polite to the portal.
 * Writes a JSON dump and a Markdown report to eval-output/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { classifyChanges } from '../src/core/classifier.ts';
import { matchActTrees } from '../src/core/matcher.ts';
import { DEFAULT_DICTIONARIES, DEFAULT_METHOD_PARAMS } from '../src/core/morphology.ts';
import { parseActToTree } from '../src/core/parser.ts';
import { discoverRadaEditions, fetchFromRadaOpenData } from '../src/core/radaFetcher.ts';
import type { ChangeRecord } from '../src/core/types.ts';

interface ActSpec {
  radaId: string;
  note: string;
  /** How many most-recent consecutive edition pairs to compare. */
  recentPairs?: number;
  /** Also compare one consecutive pair from the middle of the history. */
  midPair?: boolean;
}

const DEFAULT_ACTS: ActSpec[] = [
  { radaId: '2297-17', note: 'Закон, середній, часті точкові зміни', recentPairs: 2, midPair: true },
  { radaId: '1700-18', note: 'Великий закон, багато розділів', recentPairs: 2 },
  { radaId: '2145-19', note: 'Закон «Про освіту»', recentPairs: 2 },
  { radaId: '2939-17', note: 'Невеликий закон', recentPairs: 2, midPair: true },
  { radaId: '393/96-вр', note: 'Старий закон, ідентифікатор зі слешем', recentPairs: 2 },
  { radaId: '851-15', note: 'Закон про електронні документи', recentPairs: 2 },
  { radaId: '322-08', note: 'Кодекс (КЗпП), дуже великий', recentPairs: 1 },
  { radaId: '1306-2001-п', note: 'Постанова КМУ (ПДР), структура з пунктів', recentPairs: 1 },
  { radaId: '254к/96-вр', note: 'Конституція', recentPairs: 1 },
];

const ROOT = path.resolve(import.meta.dirname, '..');
const CACHE_DIR = path.join(ROOT, '.eval-cache');
const OUT_DIR = path.join(ROOT, 'eval-output');

function cacheFile(radaId: string, edDate: string): string {
  return path.join(CACHE_DIR, `${radaId.replace(/[^\w.-]+/g, '_')}__${edDate}.txt`);
}

async function getEditionText(radaId: string, edDate: string): Promise<string> {
  const file = cacheFile(radaId, edDate);
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  const res = await fetchFromRadaOpenData(radaId, { edDate });
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(file, res.rawText, 'utf8');
  return res.rawText;
}

function pickPairs(dates: string[], spec: ActSpec): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  const n = spec.recentPairs ?? 1;
  for (let i = dates.length - 1; i > 0 && pairs.length < n; i--) pairs.push([dates[i - 1], dates[i]]);
  if (spec.midPair && dates.length > 6) {
    const mid = Math.floor(dates.length / 2);
    pairs.push([dates[mid - 1], dates[mid]]);
  }
  return pairs;
}

function clip(s: string, n = 220): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
}

function changeSummary(c: ChangeRecord) {
  return {
    id: c.id,
    level: c.level,
    significance: c.significance,
    structType: c.structType,
    effect: c.legalEffect,
    types: c.contentTypes,
    headline: c.headline,
    explanation: clip(c.explanation, 300),
    where: c.contextPath || c.newPath || c.oldPath,
    fragments: c.fragments.slice(0, 4).map((f) => ({ old: clip(f.oldText, 160), new: clip(f.newText, 160) })),
    oldText: clip(c.oldFullText, 400),
    newText: clip(c.newFullText, 400),
  };
}

async function main() {
  const only = process.argv.slice(2);
  const acts = only.length > 0 ? DEFAULT_ACTS.filter((a) => only.includes(a.radaId)).concat(
    only.filter((id) => !DEFAULT_ACTS.some((a) => a.radaId === id)).map((radaId) => ({ radaId, note: 'з аргументів' }))
  ) : DEFAULT_ACTS;

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const results: unknown[] = [];
  const md: string[] = ['# Оцінка класифікатора', ''];

  for (const spec of acts) {
    let discovery;
    try {
      discovery = await discoverRadaEditions(spec.radaId);
    } catch (err) {
      md.push(`## ${spec.radaId} — не вдалося отримати редакції: ${(err as Error).message}`, '');
      continue;
    }
    const dates = discovery.editions
      .filter((e) => !e.isScheduled && e.category !== 'scheduled')
      .map((e) => e.edDate)
      .filter((d, i, a) => a.indexOf(d) === i)
      .sort();
    const pairs = pickPairs(dates, spec);
    md.push(`## ${discovery.title} (${spec.radaId})`, `_${spec.note}; редакцій у картці: ${dates.length}_`, '');

    for (const [oldDate, newDate] of pairs) {
      try {
        const [oldText, newText] = [await getEditionText(spec.radaId, oldDate), await getEditionText(spec.radaId, newDate)];
        const t0 = performance.now();
        const oldTree = parseActToTree(oldText, 'old');
        const newTree = parseActToTree(newText, 'new');
        const matching = matchActTrees(oldTree, newTree, DEFAULT_METHOD_PARAMS);
        const { changes, stats } = classifyChanges(oldTree, newTree, matching, DEFAULT_METHOD_PARAMS, DEFAULT_DICTIONARIES, t0);
        const ms = Math.round(performance.now() - t0);

        const byEffect: Record<string, number> = {};
        for (const c of changes) byEffect[c.legalEffect ?? '—'] = (byEffect[c.legalEffect ?? '—'] ?? 0) + 1;

        results.push({
          radaId: spec.radaId,
          title: discovery.title,
          oldDate,
          newDate,
          nodes: { old: oldTree.orderedIds.length, new: newTree.orderedIds.length },
          stats,
          byEffect,
          changes: changes.map(changeSummary),
        });

        md.push(
          `### ${oldDate} → ${newDate}`,
          `Вузлів: ${oldTree.orderedIds.length} → ${newTree.orderedIds.length}; змін: ${changes.length} ` +
            `(висока ${stats.highCount}, середня ${stats.mediumCount}, низька ${stats.lowCount}); ${ms} мс`,
          '',
          ...Object.entries(byEffect)
            .sort((a, b) => b[1] - a[1])
            .map(([k, v]) => `- ${k}: ${v}`),
          ''
        );
        console.log(`${spec.radaId} ${oldDate}→${newDate}: ${changes.length} змін (${ms} мс)`);
      } catch (err) {
        md.push(`### ${oldDate} → ${newDate}: помилка — ${(err as Error).message}`, '');
        console.error(`${spec.radaId} ${oldDate}→${newDate}:`, (err as Error).message);
      }
    }
  }

  fs.writeFileSync(path.join(OUT_DIR, 'results.json'), JSON.stringify(results, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, 'report.md'), md.join('\n'));
  console.log(`\nЗвіт: ${path.join(OUT_DIR, 'report.md')}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
