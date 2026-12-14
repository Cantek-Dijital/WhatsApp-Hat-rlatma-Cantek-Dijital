import axios from 'axios';
import type { FlowSettingsData } from '@/server/recovery/settings';
import type { TemplateView } from '@/server/whatsapp/connection';

export type TabValue = 'overview' | 'flow' | 'whatsapp' | 'history';
export type TemplateName = TemplateView['name'];

export const TEMPLATE_LABELS: Record<TemplateName, string> = {
  sepet_hatirlatma_1: 'Hatırlatma 1',
  sepet_hatirlatma_2: 'Hatırlatma 2',
  sepet_indirim: 'İndirim mesajı',
};

export const TEMPLATE_STATUS: Record<
  TemplateView['status'],
  { label: string; status: 'neutral' | 'info' | 'success' | 'danger' }
> = {
  NOT_SUBMITTED: { label: 'Gönderilmedi', status: 'neutral' },
  PENDING: { label: 'Onay bekliyor', status: 'info' },
  APPROVED: { label: 'Onaylandı', status: 'success' },
  REJECTED: { label: 'Reddedildi', status: 'danger' },
};

export const ENABLE_BLOCK_MESSAGES: Record<string, string> = {
  NOT_VERIFIED: 'Önce WhatsApp bağlantısını doğrulayın',
  WEBHOOK_NOT_VERIFIED: 'Meta bildirim (webhook) kurulumunu tamamlayın',
  WEBHOOK_NOT_SIGNED: 'Meta bildirimleri imza ile doğrulanamadı — App Secret’ı kontrol edin ve bir test mesajı gönderin',
  TEMPLATE_NOT_APPROVED: 'Kullanılan şablonlar Meta onayı bekliyor',
  IKAS_WEBHOOK_MISSING: 'ikas sipariş bildirimi kaydedilemedi; birkaç dakika içinde tekrar denenecek',
};

/** Same rule as the server's canEnableFlow: the templates the flow depends on. */
export function neededTemplates(settings: FlowSettingsData): TemplateName[] {
  const needed = new Set<TemplateName>(settings.steps.map((s) => s.templateName));
  if (settings.discountEnabled) needed.add('sepet_hatirlatma_2');
  return [...needed];
}

export function templatesApproved(settings: FlowSettingsData, templates: TemplateView[]): boolean {
  return neededTemplates(settings).every((name) => templates.find((t) => t.name === name)?.status === 'APPROVED');
}

export function formatMoney(amount: number, currencyCode: string): string {
  try {
    return new Intl.NumberFormat('tr-TR', { style: 'currency', currency: currencyCode }).format(amount);
  } catch {
    return `${new Intl.NumberFormat('tr-TR').format(amount)} ${currencyCode}`;
  }
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat('tr-TR').format(value);
}

export function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat('tr-TR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Istanbul' }).format(
    new Date(iso),
  );
}

type ErrorBody = { error?: { message?: string; reason?: string } };

export function apiErrorMessage(error: unknown, fallback: string): string {
  if (axios.isAxiosError<ErrorBody>(error)) return error.response?.data?.error?.message ?? fallback;
  return fallback;
}

export function apiErrorReason(error: unknown): string | null {
  if (axios.isAxiosError<ErrorBody>(error)) return error.response?.data?.error?.reason ?? null;
  return null;
}

export function apiErrorStatus(error: unknown): number | null {
  return axios.isAxiosError(error) ? (error.response?.status ?? null) : null;
}
