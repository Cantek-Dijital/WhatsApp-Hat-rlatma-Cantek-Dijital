import { prisma } from '@/lib/prisma';
import { serverConfig } from '@/server/config';

const DAY_MS = 86_400_000;

/** Clears personal fields of carts whose last activity is older than the retention period. Returns the number of carts anonymized. */
export async function anonymizeOldCarts(now: Date, retentionDays: number = serverConfig.retentionDays): Promise<number> {
  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS);
  const { count } = await prisma.recoveryCart.updateMany({
    where: { lastActivityDate: { lt: cutoff }, anonymizedAt: null },
    data: { phone: null, customerFirstName: null, productSummary: null, anonymizedAt: now },
  });
  return count;
}
