import { desc, eq, sql } from 'drizzle-orm';
import { creditAccounts, creditLedger } from '../../db/schema';
import type { Db, Tx } from '../../lib/db';

type LedgerReason = (typeof creditLedger.$inferInsert)['reason'];

/** Must be called inside a transaction so the ledger row and balance move together. */
export async function applyCreditChange(
  tx: Tx,
  input: { userId: string; amount: number; reason: LedgerReason; referenceId?: string },
) {
  await tx.insert(creditLedger).values({
    id: crypto.randomUUID(),
    userId: input.userId,
    amount: input.amount,
    reason: input.reason,
    referenceId: input.referenceId ?? null,
  });
  const [account] = await tx
    .insert(creditAccounts)
    .values({ userId: input.userId, balance: input.amount })
    .onConflictDoUpdate({
      target: creditAccounts.userId,
      set: { balance: sql`${creditAccounts.balance} + ${input.amount}`, updatedAt: new Date() },
    })
    .returning({ balance: creditAccounts.balance });
  return account!.balance;
}

export async function getBalance(db: Db, userId: string) {
  const [account] = await db
    .select({ balance: creditAccounts.balance })
    .from(creditAccounts)
    .where(eq(creditAccounts.userId, userId));
  return account?.balance ?? 0;
}

export async function listLedger(db: Db, userId: string, limit: number) {
  return db
    .select({ id: creditLedger.id, amount: creditLedger.amount, reason: creditLedger.reason, createdAt: creditLedger.createdAt })
    .from(creditLedger)
    .where(eq(creditLedger.userId, userId))
    .orderBy(desc(creditLedger.createdAt))
    .limit(limit);
}
