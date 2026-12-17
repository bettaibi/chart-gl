import { createMiddleware } from 'hono/factory';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../db/schema';
import type { AppEnv } from '../env';

export function createDb(hyperdrive: Hyperdrive) {
  const client = postgres(hyperdrive.connectionString, { max: 5, fetch_types: false });
  return drizzle(client, { schema });
}

export type Db = ReturnType<typeof createDb>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export const dbMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  c.set('db', createDb(c.env.HYPERDRIVE));
  await next();
});
