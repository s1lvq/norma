import crypto from 'node:crypto';

/** API віддає мітки часу у форматі `YYYY-MM-DD HH:MM:SS` (UTC) — зберігаємо цей контракт. */
export function formatTimestamp(value: Date | string): string {
  const iso = (value instanceof Date ? value : new Date(value)).toISOString();
  return iso.replace('T', ' ').slice(0, 19);
}

export function sha256Text(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}
