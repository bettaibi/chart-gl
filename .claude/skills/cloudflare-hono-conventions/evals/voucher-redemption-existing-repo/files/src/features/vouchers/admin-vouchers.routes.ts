import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import type { AppEnv } from '../../env';
import { requireAdmin } from '../../middleware/auth';
import { vouchers } from '../../db/schema';

export const adminVouchersRoutes = new Hono<AppEnv>();

adminVouchersRoutes.use('*', requireAdmin);

const createVoucherBody = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{4,32}$/),
  credits: z.number().int().positive().max(10_000),
  maxUses: z.number().int().positive().max(100_000),
  expiresAt: z.coerce.date().optional(),
});

adminVouchersRoutes.post('/', zValidator('json', createVoucherBody), async (c) => {
  const body = c.req.valid('json');
  const [voucher] = await c.var.db
    .insert(vouchers)
    .values({ id: crypto.randomUUID(), ...body, createdBy: c.var.user!.id })
    .returning();
  return c.json(voucher, 201);
});
