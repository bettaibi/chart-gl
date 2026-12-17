import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import type { AppEnv } from '../../env';
import { requireUser } from '../../middleware/auth';
import { getBalance, listLedger } from './credits.service';

export const creditsRoutes = new Hono<AppEnv>();

creditsRoutes.use('*', requireUser);

creditsRoutes.get('/balance', async (c) => {
  const balance = await getBalance(c.var.db, c.var.user!.id);
  return c.json({ balance });
});

creditsRoutes.get(
  '/ledger',
  zValidator('query', z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) })),
  async (c) => {
    const { limit } = c.req.valid('query');
    return c.json({ items: await listLedger(c.var.db, c.var.user!.id, limit) });
  },
);
