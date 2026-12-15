export type AppTemplateName = 'sepet_hatirlatma_1' | 'sepet_hatirlatma_2' | 'sepet_indirim';

export type AppTemplateDefinition = {
  name: AppTemplateName;
  language: 'tr';
  category: 'MARKETING';
  body: string;
  example: string[];
  quickReply: 'Bir daha gönderme';
};

export const APP_TEMPLATES: Record<AppTemplateName, AppTemplateDefinition> = {
  sepet_hatirlatma_1: {
    name: 'sepet_hatirlatma_1',
    language: 'tr',
    category: 'MARKETING',
    body: 'Merhaba {{1}}, {{2}} mağazasındaki sepetinde ürünlerin seni bekliyor: {{3}}. Sepetine dönmek için: {{4}} İyi alışverişler!',
    example: ['Ayşe', 'Örnek Mağaza', 'Pamuklu Tişört ve 1 ürün daha', 'https://magaza.example.com/sepet/abc123'],
    quickReply: 'Bir daha gönderme',
  },
  sepet_hatirlatma_2: {
    name: 'sepet_hatirlatma_2',
    language: 'tr',
    category: 'MARKETING',
    body: 'Merhaba {{1}}, sepetine eklediğin {{2}} hâlâ seni bekliyor. {{3}} mağazasındaki siparişini birkaç adımda tamamlayabilirsin. Sepetine dönmek için bağlantıya dokun: {{4}} İyi alışverişler!',
    example: ['Ayşe', 'Pamuklu Tişört ve 1 ürün daha', 'Örnek Mağaza', 'https://magaza.example.com/sepet/abc123'],
    quickReply: 'Bir daha gönderme',
  },
  sepet_indirim: {
    name: 'sepet_indirim',
    language: 'tr',
    category: 'MARKETING',
    body: 'Merhaba {{1}}, {{2}} sepetindeki ürünler için sana özel {{3}} indirim kodun: {{4}}. Kod {{5}} tarihine kadar geçerli. Sepetine dön: {{6}} İyi alışverişler!',
    example: [
      'Ayşe',
      'Örnek Mağaza',
      '%10',
      'WA-K7M4PX',
      '15.12.2026 21:00',
      'https://magaza.example.com/sepet/abc123',
    ],
    quickReply: 'Bir daha gönderme',
  },
};

export type TemplateContext = {
  firstName: string | null;
  storeName: string;
  productSummary: string;
  cartUrl: string;
  discountLabel?: string;
  couponCode?: string;
  validUntil?: Date;
};

const FALLBACK_NAME = 'değerli müşterimiz';

/** Formats as `dd.MM.yyyy HH:mm` in the given IANA time zone. */
function formatDateTime(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('day')}.${get('month')}.${get('year')} ${get('hour')}:${get('minute')}`;
}

/** Meta rules: no newlines/tabs, no runs of spaces, no leading/trailing whitespace; value must be non-empty. */
function sanitizeParam(value: string | null | undefined, fallback: string | null): string {
  const cleaned = (value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim();
  if (cleaned) return cleaned;
  if (fallback === null) throw new Error('Template parameter must not be empty');
  return fallback;
}

export function buildTemplateParams(name: AppTemplateName, ctx: TemplateContext, timeZone: string): string[] {
  return rawTemplateParams(name, ctx, timeZone).map((p) => sanitizeParam(p, null));
}

function rawTemplateParams(name: AppTemplateName, ctx: TemplateContext, timeZone: string): string[] {
  const firstName = sanitizeParam(ctx.firstName, FALLBACK_NAME);
  const storeName = sanitizeParam(ctx.storeName, 'mağaza');
  const productSummary = sanitizeParam(ctx.productSummary, 'ürünlerin');
  if (name === 'sepet_indirim') {
    if (!ctx.discountLabel || !ctx.couponCode || !ctx.validUntil) {
      throw new Error('sepet_indirim requires discountLabel, couponCode and validUntil');
    }
    return [
      firstName,
      storeName,
      ctx.discountLabel,
      ctx.couponCode,
      formatDateTime(ctx.validUntil, timeZone),
      ctx.cartUrl,
    ];
  }
  // Order follows each body's placeholders ({{1}}, {{2}}, ... in order of appearance).
  if (name === 'sepet_hatirlatma_2') return [firstName, productSummary, storeName, ctx.cartUrl];
  return [firstName, storeName, productSummary, ctx.cartUrl];
}

export function formatDiscountLabel(type: 'RATIO' | 'FIXED_AMOUNT', value: number, currencyCode: string): string {
  if (type === 'RATIO') return `%${value}`;
  return `${value} ${currencyCode === 'TRY' ? 'TL' : currencyCode}`;
}
