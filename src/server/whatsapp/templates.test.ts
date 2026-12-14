import { describe, expect, it } from 'vitest';
import { APP_TEMPLATES, buildTemplateParams, formatDiscountLabel } from './templates';

const ctx = {
  firstName: 'Ayşe',
  storeName: 'Moda',
  productSummary: 'Kazak ve 2 ürün daha',
  cartUrl: 'https://moda.test/cart/1',
  discountLabel: '%10',
  couponCode: 'WA-ABC234',
  validUntil: new Date('2026-12-15T18:00:00Z'),
};

describe('buildTemplateParams', () => {
  it('sepet_indirim returns 6 params in order with store-timezone date', () => {
    expect(buildTemplateParams('sepet_indirim', ctx, 'Europe/Istanbul')).toEqual([
      'Ayşe',
      'Moda',
      '%10',
      'WA-ABC234',
      '15.12.2026 21:00',
      'https://moda.test/cart/1',
    ]);
  });

  it('reminder templates return [name, store, summary, url]', () => {
    for (const n of ['sepet_hatirlatma_1', 'sepet_hatirlatma_2'] as const) {
      expect(buildTemplateParams(n, ctx, 'Europe/Istanbul')).toEqual([
        'Ayşe',
        'Moda',
        'Kazak ve 2 ürün daha',
        'https://moda.test/cart/1',
      ]);
    }
  });

  it('falls back when firstName is null', () => {
    expect(buildTemplateParams('sepet_hatirlatma_1', { ...ctx, firstName: null }, 'Europe/Istanbul')[0]).toBe(
      'değerli müşterimiz',
    );
  });

  it('formats midnight as 00:00', () => {
    const p = buildTemplateParams('sepet_indirim', { ...ctx, validUntil: new Date('2026-12-15T21:00:00Z') }, 'Europe/Istanbul');
    expect(p[4]).toBe('16.12.2026 00:00');
  });
});

describe('formatDiscountLabel', () => {
  it('formats ratio and fixed amount', () => {
    expect(formatDiscountLabel('RATIO', 10, 'TRY')).toBe('%10');
    expect(formatDiscountLabel('FIXED_AMOUNT', 50, 'TRY')).toBe('50 TL');
    expect(formatDiscountLabel('FIXED_AMOUNT', 20, 'USD')).toBe('20 USD');
  });
});

describe('param sanitising', () => {
  it('throws when a required param is empty after sanitising', () => {
    expect(() => buildTemplateParams('sepet_hatirlatma_1', { ...ctx, cartUrl: '  ' }, 'Europe/Istanbul')).toThrow();
    expect(() => buildTemplateParams('sepet_indirim', { ...ctx, couponCode: ' \n ' }, 'Europe/Istanbul')).toThrow();
    expect(() => buildTemplateParams('sepet_indirim', { ...ctx, discountLabel: '' }, 'Europe/Istanbul')).toThrow();
  });


  it('cleans whitespace and applies fallbacks', () => {
    const p = buildTemplateParams(
      'sepet_hatirlatma_1',
      { ...ctx, firstName: '  Ayşe\n', storeName: '   ', productSummary: 'Kazak\t\n  ve   şapka', cartUrl: 'https://x.test' },
      'Europe/Istanbul',
    );
    expect(p).toEqual(['Ayşe', 'mağaza', 'Kazak ve şapka', 'https://x.test']);
    expect(buildTemplateParams('sepet_hatirlatma_2', { ...ctx, productSummary: '' }, 'Europe/Istanbul')[2]).toBe('ürünlerin');
  });
});

describe('APP_TEMPLATES', () => {
  it('bodies neither start nor end with a placeholder', () => {
    for (const def of Object.values(APP_TEMPLATES)) {
      expect(def.body).not.toMatch(/^\{\{\d+\}\}/);
      expect(def.body).not.toMatch(/\{\{\d+\}\}$/);
      expect(def.body.endsWith('İyi alışverişler!')).toBe(true);
    }
  });

  it('has verbatim bodies and example counts matching placeholders', () => {
    expect(APP_TEMPLATES.sepet_indirim.body).toBe(
      'Merhaba {{1}}, {{2}} sepetindeki ürünler için sana özel {{3}} indirim kodun: {{4}}. Kod {{5}} tarihine kadar geçerli. Sepetine dön: {{6}} İyi alışverişler!',
    );
    for (const def of Object.values(APP_TEMPLATES)) {
      const count = new Set(def.body.match(/\{\{\d+\}\}/g)).size;
      expect(def.example).toHaveLength(count);
      expect(def.language).toBe('tr');
      expect(def.category).toBe('MARKETING');
      expect(def.quickReply).toBe('Bir daha gönderme');
    }
  });
});
