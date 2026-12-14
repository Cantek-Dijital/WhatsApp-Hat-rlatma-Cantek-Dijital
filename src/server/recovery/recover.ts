import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { serverConfig } from '@/server/config';

export type OrderCreatedPayload = {
  id: string;
  /** ikas CHECKOUT id (RecoveryCart.cartId stores checkout ids). */
  cartId: string | null;
  customerId: string | null;
  couponCode: string | null;
  totalFinalPrice: number;
  currencyCode?: string | null;
};

export type OrderOutcome = 'recovered' | 'no-match' | 'already-recovered';

const DAY_MS = 86_400_000;

type CartRow = NonNullable<Awaited<ReturnType<typeof prisma.recoveryCart.findFirst>>>;

async function claimCart(cart: CartRow, order: OrderCreatedPayload, now: Date): Promise<'claimed' | 'lost'> {
  return prisma.$transaction(async (tx) => {
    // Guarded by status so two concurrent deliveries cannot both win.
    const claimed = await tx.recoveryCart.updateMany({
      where: { id: cart.id, status: 'TRACKING' },
      data: {
        status: 'RECOVERED',
        recoveredOrderId: order.id,
        recoveredTotal: order.totalFinalPrice,
        recoveredAt: now,
        recoveredWithCoupon: cart.couponCode != null && order.couponCode === cart.couponCode,
      },
    });
    if (claimed.count === 0) return 'lost';
    await tx.scheduledMessage.updateMany({
      where: { recoveryCartId: cart.id, status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
    return 'claimed';
  });
}

/** Records the order's own checkout as RECOVERED so a later capture does not track it. */
async function recordOrderCheckout(merchantId: string, order: OrderCreatedPayload, now: Date): Promise<void> {
  if (!order.cartId) return;
  try {
    await prisma.recoveryCart.create({
      data: {
        merchantId,
        cartId: order.cartId,
        customerId: order.customerId,
        totalPrice: order.totalFinalPrice,
        currencyCode: order.currencyCode || 'TRY',
        lastActivityDate: now,
        status: 'RECOVERED',
        stepsSent: 0,
        recoveredOrderId: order.id,
        recoveredTotal: order.totalFinalPrice,
        recoveredAt: now,
      },
    });
  } catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
  }
}

export async function handleOrderCreated(
  merchantId: string,
  order: OrderCreatedPayload,
  now: Date,
): Promise<OrderOutcome> {
  const own = order.cartId
    ? await prisma.recoveryCart.findUnique({ where: { merchantId_cartId: { merchantId, cartId: order.cartId } } })
    : null;
  if (own?.status === 'RECOVERED') return 'already-recovered';

  let candidate: CartRow | null = own?.status === 'TRACKING' ? own : null;
  let fellBack = false;
  // At most two attempts: the cart matched by id, then the customer fallback.
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!candidate) {
      const customerId = order.customerId ?? own?.customerId ?? null;
      candidate = customerId
        ? await prisma.recoveryCart.findFirst({
            where: {
              merchantId,
              customerId,
              status: 'TRACKING',
              lastActivityDate: { gte: new Date(now.getTime() - serverConfig.lookbackDays * DAY_MS) },
            },
            orderBy: { lastActivityDate: 'desc' },
          })
        : null;
      fellBack = true;
      if (!candidate) break;
    }
    if ((await claimCart(candidate, order, now)) === 'claimed') {
      if (!own && fellBack) await recordOrderCheckout(merchantId, order, now);
      return 'recovered';
    }
    // Lost a race: re-read and decide.
    const current = await prisma.recoveryCart.findUnique({ where: { id: candidate.id } });
    if (current?.status === 'RECOVERED') return 'already-recovered';
    candidate = null;
    if (fellBack) break;
  }

  if (!own) await recordOrderCheckout(merchantId, order, now);
  return 'no-match';
}

export async function handleAppDeleted(merchantId: string, now: Date): Promise<void> {
  await prisma.$transaction([
    prisma.scheduledMessage.updateMany({ where: { merchantId, status: 'PENDING' }, data: { status: 'CANCELLED' } }),
    prisma.whatsAppConnection.deleteMany({ where: { merchantId } }),
    prisma.recoveryCart.updateMany({
      where: { merchantId },
      data: { phone: null, customerFirstName: null, anonymizedAt: now },
    }),
    prisma.optOut.deleteMany({ where: { merchantId } }),
    prisma.flowSettings.updateMany({ where: { merchantId }, data: { enabled: false } }),
    // The ikas OAuth token is a secret we no longer may use; a reinstall stores a new one. The merchant row stays.
    prisma.authToken.deleteMany({ where: { merchantId } }),
    prisma.merchant.updateMany({ where: { id: merchantId }, data: { uninstalledAt: now, webhooksRegisteredAt: null } }),
  ]);
}
