import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { planAtLeast } from '../../core/plans.ts';
import type { PlanId, UserRecord, Viewer } from '../../core/types.ts';
import { getUserBySessionToken, viewerOf } from '../db/index.ts';

export const SESSION_COOKIE = 'norma_session';

export function extractSessionToken(req: Request): string {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookieHeader = req.headers.cookie;
  if (typeof cookieHeader === 'string') {
    const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
    if (match) return decodeURIComponent(match[1]);
  }
  return '';
}

/** Користувач, якого поклав у `res.locals` middleware `requireUser` / `requireAdmin`. */
export function sessionUser(res: Response): UserRecord {
  return res.locals.user as UserRecord;
}

export function sessionViewer(res: Response): Viewer {
  return viewerOf(sessionUser(res));
}

const PUBLIC_API_PREFIXES = ['/auth/', '/cron/', '/dev/'];

/** Увесь API, окрім автентифікації, планувальника й dev-входу, доступний лише авторизованим користувачам. */
export const requireSessionForApi: RequestHandler = (req, res, next) => {
  if (PUBLIC_API_PREFIXES.some((prefix) => req.path.startsWith(prefix))) {
    next();
    return;
  }
  requireUser(req, res, next);
};

/** Роль «Авторизований користувач»: потрібна дійсна сесія. Гість отримує 401. */
export const requireUser: RequestHandler = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = await getUserBySessionToken(extractSessionToken(req));
    if (!user) {
      res.status(401).json({ error: 'Увійдіть, щоб виконати цю дію' });
      return;
    }
    res.locals.user = user;
    next();
  } catch (err) {
    next(err);
  }
};

/** Функція доступна з певного тарифу (діючого: власного або тарифу групи). */
export function requirePlan(minimum: Exclude<PlanId, 'free'>): RequestHandler {
  return (req, res, next) => {
    requireUser(req, res, (err?: unknown) => {
      if (err) return next(err);
      if (!planAtLeast(sessionUser(res).subscription.plan, minimum)) {
        res.status(403).json({
          code: 'PlanRequired',
          error: minimum === 'team' ? 'Функція доступна на тарифі «Команда»' : 'Функція доступна на тарифі Pro або «Команда»',
        });
        return;
      }
      next();
    });
  };
}

/** Адміністратор групи з діючим тарифом «Команда». */
export const requireGroupAdmin: RequestHandler = (req, res, next) => {
  requirePlan('team')(req, res, (err?: unknown) => {
    if (err) return next(err);
    if (sessionUser(res).group?.memberRole !== 'admin') {
      res.status(403).json({ error: 'Дія доступна лише адміністратору групи' });
      return;
    }
    next();
  });
};

/** Оператор платформи (ADMIN_EMAIL): глобальні налаштування методу та видалення актів. Звичайний користувач отримує 403. */
export const requireAdmin: RequestHandler = (req, res, next) => {
  requireUser(req, res, (err?: unknown) => {
    if (err) return next(err);
    if (sessionUser(res).accessRole !== 'admin') {
      res.status(403).json({ error: 'Дія доступна лише адміністратору' });
      return;
    }
    next();
  });
};

/** Пошта, якій при реєстрації та старті сервера автоматично видається роль admin (змінна ADMIN_EMAIL). */
export function isConfiguredAdminEmail(email: string): boolean {
  const configured = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  return Boolean(configured) && email.trim().toLowerCase() === configured;
}
