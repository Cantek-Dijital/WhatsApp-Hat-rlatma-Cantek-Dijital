import type { CartStatus, MessageStatus, SkipReason } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { maskPhone } from '@/server/phone';

const WINDOW_DAYS = 30;
const DEFAULT_PAGE_SIZE = 20;
const SENT_STATUSES: MessageStatus[] = ['SENT', 'DELIVERED', 'READ'];
const CAPTURED_STATUSES: CartStatus[] = ['TRACKING', 'RECOVERED', 'EXPIRED', 'SUPERSEDED'];

export type OverviewStats = {
  capturedCarts: number;
  messagesSent: number;
  recoveredCarts: number;
  recoveredRevenue: number;
  recoveredWithCoupon: number;
  currencyCode: string;
};

export type HistoryRow = {
  cartId: string;
  customerName: string | null;
  maskedPhone: string | null;
  totalPrice: number;
  currencyCode: string;
  status: CartStatus;
  skipReason: SkipReason | null;
  steps: Array<{ stepIndex: number; status: MessageStatus; sentAt: string | null; error: string | null }>;
  couponCode: string | null;
  recovered: boolean;
  lastActivityDate: string;
};

/** Last 30 days. A recovery only counts when at least one message went out first. */
export async function getOverviewStats(merchantId: string, now: Date): Promise<OverviewStats> {
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000);
  const recoveredWhere = { merchantId, createdAt: { gte: since }, status: 'RECOVERED' as const, stepsSent: { gt: 0 } };

  const [capturedCarts, messagesSent, recovered, withCoupon, latest] = await Promise.all([
    prisma.recoveryCart.count({
      where: { merchantId, createdAt: { gte: since }, status: { in: CAPTURED_STATUSES } },
    }),
    prisma.scheduledMessage.count({
      where: { merchantId, status: { in: SENT_STATUSES }, sentAt: { gte: since } },
    }),
    prisma.recoveryCart.aggregate({ where: recoveredWhere, _count: { _all: true }, _sum: { recoveredTotal: true } }),
    prisma.recoveryCart.count({ where: { ...recoveredWhere, recoveredWithCoupon: true } }),
    prisma.recoveryCart.findFirst({
      where: { merchantId },
      orderBy: { createdAt: 'desc' },
      select: { currencyCode: true },
    }),
  ]);

  return {
    capturedCarts,
    messagesSent,
    recoveredCarts: recovered._count._all,
    recoveredRevenue: Number(recovered._sum.recoveredTotal ?? 0),
    recoveredWithCoupon: withCoupon,
    currencyCode: latest?.currencyCode ?? 'TRY',
  };
}

export async function listHistory(
  merchantId: string,
  page: number,
  pageSize: number = DEFAULT_PAGE_SIZE,
): Promise<{ rows: HistoryRow[]; hasNext: boolean }> {
  const safePage = Math.max(1, Math.floor(page));
  const carts = await prisma.recoveryCart.findMany({
    where: { merchantId },
    orderBy: [{ lastActivityDate: 'desc' }, { id: 'desc' }],
    skip: (safePage - 1) * pageSize,
    take: pageSize + 1,
    include: { messages: { orderBy: { stepIndex: 'asc' } } },
  });

  const rows = carts.slice(0, pageSize).map<HistoryRow>((cart) => ({
    cartId: cart.id,
    customerName: cart.customerFirstName,
    maskedPhone: cart.phone ? maskPhone(cart.phone) : null,
    totalPrice: Number(cart.totalPrice),
    currencyCode: cart.currencyCode,
    status: cart.status,
    skipReason: cart.skipReason,
    steps: cart.messages.map((m) => ({
      stepIndex: m.stepIndex,
      status: m.status,
      sentAt: m.sentAt ? m.sentAt.toISOString() : null,
      error: m.error,
    })),
    couponCode: cart.couponCode,
    recovered: cart.status === 'RECOVERED',
    lastActivityDate: cart.lastActivityDate.toISOString(),
  }));

  return { rows, hasNext: carts.length > pageSize };
}
