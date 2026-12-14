import type { CustomerSnapshot } from '../recovery/eligibility';

export type AbandonedCart = {
  id: string;
  customerId: string | null;
  totalPrice: number;
  currencyCode: string;
  lastActivityDate: Date;
  itemNames: string[];
  itemCount: number;
};

const MAX_SUMMARY_LENGTH = 60;
const DEFAULT_CURRENCY = 'TRY';

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

/** Short product phrase for the WhatsApp template, at most 60 characters. */
export function buildProductSummary(itemNames: string[], itemCount: number): string {
  const first = itemNames[0]?.trim();
  if (!first) return 'ürünlerin';
  const others = Math.max(itemCount, itemNames.length) - 1;
  if (others < 1) return truncate(first, MAX_SUMMARY_LENGTH);
  const suffix = ` ve ${others} ürün daha`;
  return `${truncate(first, MAX_SUMMARY_LENGTH - suffix.length)}${suffix}`;
}

export function cartUrl(storefrontUrl: string | null, storeName: string): string {
  const base = storefrontUrl ? storefrontUrl.replace(/\/+$/, '') : `https://${storeName}.myikas.com`;
  return `${base}/cart`;
}

export type CheckoutNode = {
  id: string;
  cart?: {
    customerId?: string | null;
    totalPrice: number;
    currencyCode?: string | null;
    itemCount: number;
    lastActivityDate: number;
    items: Array<{ variant: { name: string } }>;
  } | null;
};

/** Maps an ikas checkout node (id = checkout id) to the domain cart; null when the checkout has no cart. */
export function mapCheckoutToAbandonedCart(node: CheckoutNode): AbandonedCart | null {
  const cart = node.cart;
  if (!cart) return null;
  return {
    id: node.id,
    customerId: cart.customerId || null,
    totalPrice: cart.totalPrice,
    currencyCode: cart.currencyCode || DEFAULT_CURRENCY,
    lastActivityDate: new Date(cart.lastActivityDate),
    itemNames: cart.items.map((item) => item.variant.name),
    itemCount: cart.itemCount,
  };
}

export type CustomerNode = {
  id: string;
  firstName?: string | null;
  phone?: string | null;
  smsSubscriptionStatus?: string | null;
};

export function mapCustomerToSnapshot(node: CustomerNode): CustomerSnapshot {
  return {
    id: node.id,
    firstName: node.firstName || null,
    phone: node.phone || null,
    smsSubscriptionStatus: node.smsSubscriptionStatus ?? null,
  };
}
