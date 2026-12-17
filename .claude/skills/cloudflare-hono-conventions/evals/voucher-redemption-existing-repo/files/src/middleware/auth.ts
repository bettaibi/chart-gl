import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../env';
import { getAuth } from '../lib/auth';
import { forbidden, unauthorized } from '../lib/errors';

export const sessionMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  const session = await getAuth(c.env, c.var.db).api.getSession({ headers: c.req.raw.headers });
  c.set('user', session ? { id: session.user.id, email: session.user.email, role: session.user.role } : null);
  await next();
});

export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.var.user) throw unauthorized();
  await next();
});

export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.var.user) throw unauthorized();
  if (c.var.user.role !== 'admin') throw forbidden();
  await next();
});
