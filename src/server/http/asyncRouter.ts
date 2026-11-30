import express from 'express';

type Method = 'get' | 'post' | 'put' | 'delete' | 'patch';
const METHODS: Method[] = ['get', 'post', 'put', 'delete', 'patch'];

/** Express 4 does not forward rejected promises from async handlers; route them to the error handler. */
export function wrapAsyncRoutes<T extends express.Application | express.Router>(target: T): T {
  for (const method of METHODS) {
    const original = (target[method] as (...args: unknown[]) => unknown).bind(target);
    (target as unknown as Record<string, unknown>)[method] = (...args: unknown[]) => {
      if (args.length < 2) return original(...args);
      const wrapped = args.map((h, i) =>
        i > 0 && typeof h === 'function'
          ? (req: express.Request, res: express.Response, next: express.NextFunction) =>
              Promise.resolve((h as express.RequestHandler)(req, res, next)).catch(next)
          : h
      );
      return original(...wrapped);
    };
  }
  return target;
}

export function createRouter(): express.Router {
  return wrapAsyncRoutes(express.Router());
}
