import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { serverConfig } from '@/server/config';
import type { AppTemplateName } from '@/server/whatsapp/templates';
import { computeStepSendAt } from './schedule';

export type FlowStep = { delayMinutes: number; templateName: AppTemplateName; withDiscount: boolean };
export type DiscountSettings = {
  type: 'RATIO' | 'FIXED_AMOUNT';
  value: number;
  validityHours: number;
  minCartTotal: number | null;
};
export type FlowSettingsData = {
  steps: FlowStep[];
  discountEnabled: boolean;
  discount: DiscountSettings;
  quietHours: { start: string; end: string } | null;
  minCartTotal: number | null;
};

export const DEFAULT_FLOW_SETTINGS: FlowSettingsData = {
  steps: [
    { delayMinutes: 60, templateName: 'sepet_hatirlatma_1', withDiscount: false },
    { delayMinutes: 1440, templateName: 'sepet_hatirlatma_2', withDiscount: false },
    { delayMinutes: 2880, templateName: 'sepet_indirim', withDiscount: true },
  ],
  discountEnabled: true,
  discount: { type: 'RATIO', value: 10, validityHours: 48, minCartTotal: null },
  quietHours: { start: '21:00', end: '09:00' },
  minCartTotal: null,
};

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:mm bekleniyor');

const stepSchema = z.object({
  delayMinutes: z.number().int().positive(),
  templateName: z.enum(['sepet_hatirlatma_1', 'sepet_hatirlatma_2', 'sepet_indirim']),
  withDiscount: z.boolean(),
});

const discountSchema = z
  .object({
    type: z.enum(['RATIO', 'FIXED_AMOUNT']),
    value: z.number().positive(),
    validityHours: z.number().int().positive(),
    minCartTotal: z.number().nonnegative().nullable(),
  })
  .refine((d) => d.type !== 'RATIO' || d.value <= 100, { message: 'Oran 100\'ü geçemez', path: ['value'] });

export const flowSettingsSchema: z.ZodType<FlowSettingsData> = z
  .object({
    steps: z.array(stepSchema).min(1).max(3),
    discountEnabled: z.boolean(),
    discount: discountSchema,
    quietHours: z.object({ start: hhmm, end: hhmm }).nullable(),
    minCartTotal: z.number().nonnegative().nullable(),
  })
  .superRefine((data, ctx) => {
    data.steps.forEach((step, i) => {
      if (i > 0 && step.delayMinutes <= data.steps[i - 1].delayMinutes) {
        ctx.addIssue({ code: 'custom', message: 'Gecikmeler kesin artan olmalı', path: ['steps', i, 'delayMinutes'] });
      }
      if (step.withDiscount && i !== data.steps.length - 1) {
        ctx.addIssue({ code: 'custom', message: 'İndirim yalnızca son adımda olabilir', path: ['steps', i, 'withDiscount'] });
      }
    });
  });

export async function loadFlowSettings(merchantId: string): Promise<{
  enabled: boolean;
  data: FlowSettingsData;
  campaignId: string | null;
  campaignConfigHash: string | null;
}> {
  const row = await prisma.flowSettings.findUnique({ where: { merchantId } });
  if (!row) {
    return { enabled: false, data: DEFAULT_FLOW_SETTINGS, campaignId: null, campaignConfigHash: null };
  }
  return {
    enabled: row.enabled,
    data: flowSettingsSchema.parse(row.settingsJson),
    campaignId: row.campaignId,
    campaignConfigHash: row.campaignConfigHash,
  };
}

function scheduleShapeChanged(a: FlowSettingsData, b: FlowSettingsData): boolean {
  const delays = (d: FlowSettingsData) => d.steps.map((s) => s.delayMinutes).join(',');
  return delays(a) !== delays(b) || JSON.stringify(a.quietHours) !== JSON.stringify(b.quietHours);
}

export async function saveFlowSettings(
  merchantId: string,
  input: { enabled: boolean; data: FlowSettingsData },
): Promise<void> {
  const data = flowSettingsSchema.parse(input.data);

  await prisma.$transaction(async (tx) => {
    const existing = await tx.flowSettings.findUnique({ where: { merchantId } });
    const previous = existing ? flowSettingsSchema.parse(existing.settingsJson) : DEFAULT_FLOW_SETTINGS;
    const wasEnabled = existing?.enabled ?? false;

    await tx.flowSettings.upsert({
      where: { merchantId },
      create: { merchantId, enabled: input.enabled, settingsJson: data },
      update: { enabled: input.enabled, settingsJson: data },
    });

    if (wasEnabled && !input.enabled) {
      await tx.scheduledMessage.updateMany({
        where: { merchantId, status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });
      return;
    }

    if (!scheduleShapeChanged(previous, data)) return;

    const merchant = await tx.merchant.findUnique({ where: { id: merchantId } });
    const timeZone = merchant?.timezone ?? serverConfig.timezoneDefault;
    const pending = await tx.scheduledMessage.findMany({
      where: { merchantId, status: 'PENDING' },
      include: { recoveryCart: { select: { lastActivityDate: true } } },
    });
    for (const message of pending) {
      const step = data.steps[message.stepIndex];
      if (!step) {
        await tx.scheduledMessage.update({ where: { id: message.id }, data: { status: 'CANCELLED' } });
        continue;
      }
      const sendAt = computeStepSendAt(message.recoveryCart.lastActivityDate, step, data.quietHours, timeZone);
      await tx.scheduledMessage.update({ where: { id: message.id }, data: { sendAt } });
    }
  });
}
