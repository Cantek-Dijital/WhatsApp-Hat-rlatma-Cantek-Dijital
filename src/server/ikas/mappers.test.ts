import { describe, expect, it } from 'vitest';
import { buildProductSummary, cartUrl, mapCheckoutToAbandonedCart, mapCustomerToSnapshot } from './mappers';

describe('buildProductSummary', () => {
  it('uses the single product name', () => {
    expect(buildProductSummary(['Mavi Gömlek'], 1)).toBe('Mavi Gömlek');
  });
  it('adds a remaining-count suffix for multiple items', () => {
    expect(buildProductSummary(['Mavi Gömlek', 'Kot'], 3)).toBe('Mavi Gömlek ve 2 ürün daha');
  });
  it('falls back when there are no names', () => {
    expect(buildProductSummary([], 0)).toBe('ürünlerin');
  });
  it('truncates long names with an ellipsis', () => {
    const single = buildProductSummary(['A'.repeat(80)], 1);
    expect(single.length).toBeLessThanOrEqual(60);
    expect(single.endsWith('…')).toBe(true);
    const multi = buildProductSummary(['A'.repeat(80)], 4);
    expect(multi.length).toBeLessThanOrEqual(60);
    expect(multi.endsWith(' ve 3 ürün daha')).toBe(true);
  });
});

describe('cartUrl', () => {
  it('appends /cart to the storefront url', () => {
    expect(cartUrl('https://demo.com', 'demo')).toBe('https://demo.com/cart');
    expect(cartUrl('https://demo.com/', 'demo')).toBe('https://demo.com/cart');
  });
  it('falls back to the myikas subdomain', () => {
    expect(cartUrl(null, 'demo')).toBe('https://demo.myikas.com/cart');
  });
});

describe('mapCheckoutToAbandonedCart', () => {
  const node = {
    id: 'chk-1',
    cart: {
      customerId: 'cus-1',
      totalPrice: 249.9,
      currencyCode: 'TRY',
      itemCount: 3,
      lastActivityDate: 1_765_700_000_000,
      items: [{ variant: { name: 'Mavi Gömlek' } }, { variant: { name: 'Kot' } }],
    },
  };

  it('maps ms timestamp to Date and collects item names', () => {
    expect(mapCheckoutToAbandonedCart(node)).toEqual({
      id: 'chk-1',
      customerId: 'cus-1',
      totalPrice: 249.9,
      currencyCode: 'TRY',
      lastActivityDate: new Date(1_765_700_000_000),
      itemNames: ['Mavi Gömlek', 'Kot'],
      itemCount: 3,
    });
  });
  it('maps guest carts to a null customerId and defaults the currency', () => {
    const mapped = mapCheckoutToAbandonedCart({ id: 'c', cart: { ...node.cart, customerId: undefined, currencyCode: undefined } });
    expect(mapped?.customerId).toBeNull();
    expect(mapped?.currencyCode).toBe('TRY');
  });
  it('returns null when the checkout has no cart', () => {
    expect(mapCheckoutToAbandonedCart({ id: 'c', cart: undefined })).toBeNull();
  });
});

describe('mapCustomerToSnapshot', () => {
  it('maps the customer node', () => {
    expect(mapCustomerToSnapshot({ id: 'cus-1', firstName: 'Ayşe', phone: '5321234567', smsSubscriptionStatus: 'SUBSCRIBED' })).toEqual({
      id: 'cus-1',
      firstName: 'Ayşe',
      phone: '5321234567',
      smsSubscriptionStatus: 'SUBSCRIBED',
    });
  });
  it('maps missing optionals to null', () => {
    expect(mapCustomerToSnapshot({ id: 'cus-2', firstName: '' })).toEqual({ id: 'cus-2', firstName: null, phone: null, smsSubscriptionStatus: null });
  });
});
