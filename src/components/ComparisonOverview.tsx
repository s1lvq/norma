import type { ReactNode } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import type { ComparisonSummaryRecord, DigestResult } from '../core/types.ts';
import { formatUaDateLong } from '../utils/dateFormat.ts';

/** Ukrainian plural: plural(5, ['зміна', 'зміни', 'змін']) → 'змін'. */
export function plural(n: number, forms: [string, string, string]): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return forms[0];
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1];
  return forms[2];
}

function joinUa(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} і ${items[items.length - 1]}`;
}

function capitalize(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** One plain-language paragraph: what needs action, and which of your documents to update. */
function buildLead(summary: ComparisonSummaryRecord, digest: DigestResult): string {
  const { highCount, mediumCount, lowCount, totalChanges } = summary.stats;
  if (totalChanges === 0) return 'Редакції збігаються — змін не знайдено.';

  const parts: string[] = [];
  if (highCount > 0) {
    parts.push(`${highCount} ${plural(highCount, ['зміна вимагає', 'зміни вимагають', 'змін вимагають'])} дій`);
  }
  if (mediumCount > 0) {
    parts.push(`${mediumCount} ${plural(mediumCount, ['уточнює', 'уточнюють', 'уточнюють'])} зміст норм`);
  }
  if (lowCount > 0) {
    parts.push(`${lowCount} — ${plural(lowCount, ['технічна правка', 'технічні правки', 'технічних правок'])}`);
  }
  let lead =
    highCount + mediumCount === 0
      ? `Усі ${totalChanges} ${plural(totalChanges, ['зміна', 'зміни', 'змін'])} технічні — зміст норм не змінився.`
      : `${capitalize(joinUa(parts))}.`;

  const docs = digest.reviewGroups.map((g) => `«${g.documentTitle}»`);
  if (docs.length > 0) {
    lead += ` Перевірте ${docs.length === 1 ? 'документ' : 'документи'} ${joinUa(docs)}.`;
  }
  return lead;
}

interface ComparisonOverviewProps {
  summary: ComparisonSummaryRecord;
  digest: DigestResult;
  /** Section tabs, under the title. */
  tabs?: ReactNode;
  /** Controls on the right of the title (e.g. the comparison switcher). */
  actions?: ReactNode;
}

/** Top of the page: which act, which two editions, the section tabs, and a plain-language lead. */
export function ComparisonOverview({ summary, digest, tabs, actions }: ComparisonOverviewProps) {
  const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}/.test(s);
  const when = (s: string) => (isDate(s) ? formatUaDateLong(s) : s);
  const lead = buildLead(summary, digest);
  return (
    <section aria-labelledby="overview-title" className="lg:pt-[22px]">
      <div className="flex flex-wrap items-start justify-between gap-4 px-[21px]">
        <div className="min-w-0">
          <h1
            id="overview-title"
            className="text-[26px] sm:text-[30px] font-bold tracking-[-0.02em] leading-tight text-[var(--text)] text-balance"
          >
            {summary.radaId && summary.radaId !== 'quick' && (
              <span className="font-semibold text-[var(--muted-2)] mr-2.5">{summary.radaId}</span>
            )}
            {summary.documentTitle}
          </h1>
          <p className="mt-2 inline-flex flex-wrap items-center gap-2 text-[14px] text-[var(--muted)]">
            <span className="font-medium text-[var(--text)]">{when(summary.newEdDate)}</span>
            <ArrowLeftRight className="w-4 h-4 text-[var(--muted-2)]" aria-label="порівняно з" />
            <span>{when(summary.oldEdDate)}</span>
          </p>
          {lead && (
            <p className="mt-3 text-[13.5px] leading-relaxed text-[var(--muted)] max-w-2xl">
              {lead}
            </p>
          )}
        </div>
        {actions && <div className="shrink-0">{actions}</div>}
      </div>
      {tabs && <div className="mt-4 px-[9px] border-b border-[var(--line)]">{tabs}</div>}
    </section>
  );
}
