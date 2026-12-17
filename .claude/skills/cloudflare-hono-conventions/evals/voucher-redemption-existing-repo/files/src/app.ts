import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { AppEnv } from './env';
import { AppError } from './lib/errors';
import { dbMiddleware } from './lib/db';
import { sessionMiddleware } from './middleware/auth';
import { creditsRoutes } from './features/credits/credits.routes';
import { adminVouchersRoutes } from './features/vouchers/admin-vouchers.routes';

export const app = new Hono<AppEnv>();

app.use('*', (c, next) => cors({ origin: c.env.APP_ORIGIN, credentials: true })(c, next));
app.use('*', dbMiddleware);
app.use('*', sessionMiddleware);

app.route('/credits', creditsRoutes);
app.route('/admin/vouchers', adminVouchersRoutes);

app.onError((err, c) => {
  if (err instanceof AppError) {
    return c.json({ error: { code: err.code, message: err.message } }, err.status);
  }
  console.error(JSON.stringify({ level: 'error', path: c.req.path, message: err.message }));
  return c.json({ error: { code: 'internal_error', message: 'Internal server error' } }, 500);
});
