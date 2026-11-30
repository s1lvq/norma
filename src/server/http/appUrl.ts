// Where links in emails point. Set APP_URL in production.
export function getAppUrl(): string {
  const fromEnv = process.env.APP_URL?.trim();
  if (fromEnv) return fromEnv.endsWith('/') ? fromEnv : `${fromEnv}/`;
  return `http://localhost:${Number(process.env.PORT) || 3000}/`;
}
