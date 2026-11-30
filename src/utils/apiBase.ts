// Backend origin. Empty in local dev (same origin as Vite); set VITE_API_URL at build time for GitHub Pages.
export const API_BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '');

export const AUTH_TOKEN_KEY = 'norma_auth_token';

function storedToken(): string | null {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
}

/** fetch, який додає токен сесії (якщо користувач увійшов), щоб сервер визначив його роль. */
export function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const token = storedToken();
  if (!token) return fetch(input, init);
  const headers = new Headers(init.headers);
  if (!headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
  return fetch(input, { ...init, headers });
}
