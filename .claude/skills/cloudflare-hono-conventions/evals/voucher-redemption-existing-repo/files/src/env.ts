import type { Db } from './lib/db';

export interface Bindings {
  HYPERDRIVE: Hyperdrive;
  APP_ORIGIN: string;
  BETTER_AUTH_SECRET: string;
}

export interface SessionUser {
  id: string;
  email: string;
  role: 'user' | 'admin';
}

export type AppEnv = {
  Bindings: Bindings;
  Variables: { db: Db; user: SessionUser | null };
};
