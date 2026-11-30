/**
 * Format an ISO / YYYYMMDD / DD.MM.YYYY date string into Ukrainian DD.MM.YYYY format.
 * Leaves non-date strings (e.g., "Умовна (дата не визначена)") untouched.
 */
export function formatUaDate(raw: string | null | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  const iso = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    return `${iso[3]}.${iso[2]}.${iso[1]}`;
  }
  const compact = trimmed.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compact) {
    return `${compact[3]}.${compact[2]}.${compact[1]}`;
  }
  return trimmed;
}

const UA_MONTHS_GENITIVE = [
  'січня',
  'лютого',
  'березня',
  'квітня',
  'травня',
  'червня',
  'липня',
  'серпня',
  'вересня',
  'жовтня',
  'листопада',
  'грудня',
];

/** "2025-06-14" → "14 червня 2025". Falls back to formatUaDate for anything else. */
export function formatUaDateLong(raw: string | null | undefined): string {
  if (!raw) return '';
  const short = formatUaDate(raw);
  const m = short.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!m) return short;
  const month = UA_MONTHS_GENITIVE[Number(m[2]) - 1];
  return month ? `${Number(m[1])} ${month} ${m[3]}` : short;
}

const UA_MONTHS_SHORT = ['січ', 'лют', 'бер', 'квіт', 'трав', 'черв', 'лип', 'серп', 'вер', 'жовт', 'лист', 'груд'];

/** "2025-06-14" → "14 черв 2025" (or "14 черв" when withYear is false). */
export function formatUaDateShort(raw: string | null | undefined, withYear = true): string {
  if (!raw) return '';
  const short = formatUaDate(raw);
  const m = short.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!m) return short;
  const month = UA_MONTHS_SHORT[Number(m[2]) - 1];
  if (!month) return short;
  return withYear ? `${Number(m[1])} ${month} ${m[3]}` : `${Number(m[1])} ${month}`;
}
