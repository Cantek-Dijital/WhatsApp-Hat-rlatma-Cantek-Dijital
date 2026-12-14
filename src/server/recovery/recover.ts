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

export async function handleOrderCreated(
  merchantId: string,
  order: OrderCreatedPayload,
  now: Date,
): Promise<OrderOutcome> {
  let cart = order.cartId
    ? await prisma.recoveryCart.findUnique({ where: { merchantId_cartId: { merchantId, cartId: order.cartId } } })
    : null;

  if (cart?.status === 'RECOVERED') return 'already-recovered';
  if (cart && cart.status !== 'TRACKING') return 'no-match';

  if (!cart && order.customerId) {
    cart = await prisma.recoveryCart.findFirst({
      where: {
        merchantId,
        customerId: order.customerId,
        status: 'TRACKING',
        lastActivityDate: { gte: new Date(now.getTime() - serverConfig.lookbackDays * DAY_MS) },
      },
      orderBy: { lastActivityDate: 'desc' },
    });
  }

  if (cart) {
    const cartRow = cart;
    return prisma.$transaction(async (tx) => {
      // Guarded by status so two concurrent deliveries cannot both win.
      const claimed = await tx.recoveryCart.updateMany({
        where: { id: cartRow.id, status: 'TRACKING' },
        data: {
          status: 'RECOVERED',
          recoveredOrderId: order.id,
          recoveredTotal: order.totalFinalPrice,
          recoveredAt: now,
          recoveredWithCoupon: cartRow.couponCode != null && order.couponCode === cartRow.couponCode,
        },
      });
      if (claimed.count === 0) return 'already-recovered';
      await tx.scheduledMessage.updateMany({
        where: { recoveryCartId: cartRow.id, status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });
      return 'recovered';
    });
  }

  if (order.cartId) {
    // Order arrived before the cart was captured: record it so a later capture skips the cart.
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
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return 'already-recovered';
      throw e;
    }
  }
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
    prisma.merchant.updateMany({ where: { id: merchantId }, data: { uninstalledAt: now } }),
  ]);
}
