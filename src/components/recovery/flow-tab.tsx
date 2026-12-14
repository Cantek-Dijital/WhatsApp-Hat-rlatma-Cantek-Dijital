'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { Banner } from '@/components/ikas/banner';
import { SettingsGroup } from '@/components/ikas/layout';
import { SettingRow } from '@/components/ikas/setting-row';
import { ToggleSection } from '@/components/ikas/toggle-section';
import { UnsavedBar } from '@/components/ikas/unsaved-bar';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { ApiRequests } from '@/lib/api-requests';
import type { FlowSettingsData, FlowStep } from '@/server/recovery/settings';
import type { TemplateView } from '@/server/whatsapp/connection';
import {
  ENABLE_BLOCK_MESSAGES,
  TEMPLATE_LABELS,
  apiErrorMessage,
  apiErrorReason,
  apiErrorStatus,
  type TemplateName,
} from './recovery-format';
import type { FlowState } from './use-recovery-data';

type Props = {
  token: string;
  flow: FlowState;
  templates: TemplateView[];
  /** Unsaved edits live in RecoveryPanel so they survive tab switches. */
  draft: FlowSettingsData;
  onDraftChange: (draft: FlowSettingsData | null) => void;
  onSaved: (flow: FlowState) => void;
};

const MAX_STEPS = 3;

const TEMPLATE_NAMES = Object.keys(TEMPLATE_LABELS) as TemplateName[];

/** Mirrors the server schema so the merchant sees the problem before saving. */
export function validateFlow(data: FlowSettingsData): string | null {
  for (let i = 0; i < data.steps.length; i++) {
    const step = data.steps[i];
    if (!Number.isInteger(step.delayMinutes) || step.delayMinutes <= 0) return `${i + 1}. adımın gecikmesi 0’dan büyük olmalı`;
    if (i > 0 && step.delayMinutes <= data.steps[i - 1].delayMinutes) return 'Gecikmeler kesin artan olmalı';
  }
  if (data.discountEnabled) {
    const { type, value, validityHours } = data.discount;
    if (!(value > 0)) return 'İndirim değeri 0’dan büyük olmalı';
    if (type === 'RATIO' && value > 100) return 'İndirim oranı 100’ü geçemez';
    if (!Number.isInteger(validityHours) || validityHours <= 0) return 'Kod geçerlilik süresi 0’dan büyük bir tam sayı olmalı';
  }
  return null;
}

/** Discount is one control: it applies on the last step only, so every step's flag follows `discountEnabled`. */
export function normalizeFlow(data: FlowSettingsData): FlowSettingsData {
  const last = data.steps.length - 1;
  return { ...data, steps: data.steps.map((s, i) => ({ ...s, withDiscount: data.discountEnabled && i === last })) };
}

function nullableNumber(raw: string): number | null {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function FlowTab({ token, flow, templates, draft, onDraftChange, onSaved }: Props) {
  function setDraft(update: (prev: FlowSettingsData) => FlowSettingsData) {
    onDraftChange(normalizeFlow(update(draft)));
  }
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [blockReason, setBlockReason] = useState<string | null>(null);

  const dirty = JSON.stringify(draft) !== JSON.stringify(flow.data);
  const problem = validateFlow(draft);
  const templateStatus = (name: TemplateName) => templates.find((t) => t.name === name)?.status ?? 'NOT_SUBMITTED';

  function showBlock(error: unknown): boolean {
    if (apiErrorStatus(error) !== 409) return false;
    const reason = apiErrorReason(error);
    const message = (reason && ENABLE_BLOCK_MESSAGES[reason]) || apiErrorMessage(error, 'Akış etkinleştirilemedi');
    setBlockReason(message);
    toast.error(message);
    return true;
  }

  async function save(enabled: boolean, data: FlowSettingsData, successMessage: string): Promise<boolean> {
    setBlockReason(null);
    try {
      const res = await ApiRequests.recovery.saveSettings(token, { enabled, data });
      onSaved({ enabled, data, ikasWebhookRegistered: res.data?.data?.ikasWebhookRegistered ?? flow.ikasWebhookRegistered });
      toast.success(successMessage);
      return true;
    } catch (error) {
      if (!showBlock(error)) {
        toast.error(`Ayarlar kaydedilemedi. ${apiErrorMessage(error, 'Girdiğiniz değerleri kontrol edip tekrar deneyin.')}`);
      }
      return false;
    }
  }

  async function handleSave() {
    if (problem) {
      toast.error(problem);
      return;
    }
    setSaving(true);
    await save(flow.enabled, normalizeFlow(draft), 'Akış ayarları kaydedildi');
    setSaving(false);
  }

  async function handleToggle(next: boolean) {
    setToggling(true);
    await save(next, flow.data, next ? 'Akış açıldı' : 'Akış kapatıldı');
    setToggling(false);
  }

  function updateStep(index: number, patch: Partial<FlowStep>) {
    setDraft((prev) => ({ ...prev, steps: prev.steps.map((s, i) => (i === index ? { ...s, ...patch } : s)) }));
  }

  function addStep() {
    const last = draft.steps[draft.steps.length - 1];
    const firstApproved = TEMPLATE_NAMES.find((name) => templateStatus(name) === 'APPROVED') ?? last.templateName;
    setDraft((prev) => ({
      ...prev,
      steps: [...prev.steps, { delayMinutes: last.delayMinutes + 1440, templateName: firstApproved, withDiscount: false }],
    }));
  }

  function removeStep(index: number) {
    setDraft((prev) => ({ ...prev, steps: prev.steps.filter((_, i) => i !== index) }));
  }

  return (
    <div className="flex flex-col gap-6 pb-16">
      {blockReason && (
        <Banner status="warning" title="Akış etkinleştirilemedi" onDismiss={() => setBlockReason(null)}>
          {blockReason}
        </Banner>
      )}

      <ToggleSection
        title="Sepet hatırlatma akışı"
        description={
          dirty ? 'Önce değişiklikleri kaydedin' : 'Açıkken terk edilen sepetlere aşağıdaki adımlarla WhatsApp mesajı gönderilir.'
        }
        meta={
          <Badge status={flow.enabled ? 'success' : 'neutral'} dot>
            {flow.enabled ? 'Aktif' : 'Kapalı'}
          </Badge>
        }
        checked={flow.enabled}
        onCheckedChange={(next) => void handleToggle(next)}
        disabled={toggling || saving || dirty}
      />

      <SettingsGroup label="Mesaj adımları" hint="Gecikme, sepetteki son hareketten itibaren hesaplanır. Yalnızca Meta onaylı şablonlar seçilebilir.">
        <Card>
          <CardContent className="flex flex-col divide-y">
            {draft.steps.map((step, index) => {
              const hours = Math.floor(step.delayMinutes / 60);
              const minutes = step.delayMinutes % 60;
              return (
                <div key={index} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm font-medium">{index + 1}. adım</p>
                    {draft.steps.length > 1 && (
                      <Button variant="ghost" size="xs" onClick={() => removeStep(index)}>
                        Adımı kaldır
                      </Button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <Field>
                      <FieldLabel htmlFor={`step-${index}-hours`}>Saat</FieldLabel>
                      <Input
                        id={`step-${index}-hours`}
                        type="number"
                        min={0}
                        value={hours}
                        onChange={(e) => updateStep(index, { delayMinutes: Math.max(0, Math.floor(Number(e.target.value) || 0)) * 60 + minutes })}
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor={`step-${index}-minutes`}>Dakika</FieldLabel>
                      <Input
                        id={`step-${index}-minutes`}
                        type="number"
                        min={0}
                        max={59}
                        value={minutes}
                        onChange={(e) =>
                          updateStep(index, {
                            delayMinutes: hours * 60 + Math.min(59, Math.max(0, Math.floor(Number(e.target.value) || 0))),
                          })
                        }
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor={`step-${index}-template`}>Şablon</FieldLabel>
                      <Select value={step.templateName} onValueChange={(v) => updateStep(index, { templateName: v as TemplateName })}>
                        <SelectTrigger id={`step-${index}-template`} className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {TEMPLATE_NAMES.map((name) => {
                            const approved = templateStatus(name) === 'APPROVED';
                            return (
                              <SelectItem key={name} value={name} disabled={!approved && name !== step.templateName}>
                                {TEMPLATE_LABELS[name]}
                                {approved ? '' : ' (onay bekliyor)'}
                              </SelectItem>
                            );
                          })}
                        </SelectContent>
                      </Select>
                    </Field>
                  </div>
                </div>
              );
            })}
            {draft.steps.length < MAX_STEPS && (
              <div className="pt-4">
                <Button variant="outline" size="sm" onClick={addStep}>
                  Adım ekle
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </SettingsGroup>

      <SettingsGroup label="İndirim" hint="Son adımda müşteriye özel, süreli bir indirim kodu üretilir. Müşteri başına 30 günde en fazla 1 kod gönderilir.">
        <Card>
          <CardContent className="flex flex-col gap-4">
            <SettingRow
              title="Son adımda indirim kodu gönder"
              htmlFor="discount-enabled"
              control={
                <Switch
                  id="discount-enabled"
                  checked={draft.discountEnabled}
                  onCheckedChange={(checked) => setDraft((prev) => ({ ...prev, discountEnabled: checked }))}
                />
              }
            />
            {draft.discountEnabled && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="discount-type">İndirim türü</FieldLabel>
                  <Select
                    value={draft.discount.type}
                    onValueChange={(v) => setDraft((prev) => ({ ...prev, discount: { ...prev.discount, type: v as 'RATIO' | 'FIXED_AMOUNT' } }))}
                  >
                    <SelectTrigger id="discount-type" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="RATIO">Yüzde (%)</SelectItem>
                      <SelectItem value="FIXED_AMOUNT">Sabit tutar</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel htmlFor="discount-value">{draft.discount.type === 'RATIO' ? 'İndirim oranı (%)' : 'İndirim tutarı'}</FieldLabel>
                  <Input
                    id="discount-value"
                    type="number"
                    min={0}
                    value={draft.discount.value}
                    onChange={(e) => setDraft((prev) => ({ ...prev, discount: { ...prev.discount, value: Number(e.target.value) } }))}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="discount-validity">Kod geçerliliği (saat)</FieldLabel>
                  <Input
                    id="discount-validity"
                    type="number"
                    min={1}
                    value={draft.discount.validityHours}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, discount: { ...prev.discount, validityHours: Math.floor(Number(e.target.value)) } }))
                    }
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="discount-min">Kod için minimum sepet tutarı</FieldLabel>
                  <Input
                    id="discount-min"
                    type="number"
                    min={0}
                    placeholder="Sınır yok"
                    value={draft.discount.minCartTotal ?? ''}
                    onChange={(e) => setDraft((prev) => ({ ...prev, discount: { ...prev.discount, minCartTotal: nullableNumber(e.target.value) } }))}
                  />
                </Field>
              </div>
            )}
          </CardContent>
        </Card>
      </SettingsGroup>

      <SettingsGroup label="Sessiz saatler" hint="Bu aralıkta mesaj gönderilmez; mesajlar aralığın bitişine ertelenir. Saatler İstanbul saatine göredir.">
        <Card>
          <CardContent className="flex flex-col gap-4">
            <SettingRow
              title="Sessiz saatleri kullan"
              htmlFor="quiet-enabled"
              control={
                <Switch
                  id="quiet-enabled"
                  checked={draft.quietHours !== null}
                  onCheckedChange={(checked) =>
                    setDraft((prev) => ({ ...prev, quietHours: checked ? { start: '21:00', end: '09:00' } : null }))
                  }
                />
              }
            />
            {draft.quietHours && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="quiet-start">Başlangıç</FieldLabel>
                  <Input
                    id="quiet-start"
                    type="time"
                    value={draft.quietHours.start}
                    onChange={(e) => e.target.value && setDraft((prev) => ({ ...prev, quietHours: { start: e.target.value, end: prev.quietHours?.end ?? '09:00' } }))}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="quiet-end">Bitiş</FieldLabel>
                  <Input
                    id="quiet-end"
                    type="time"
                    value={draft.quietHours.end}
                    onChange={(e) => e.target.value && setDraft((prev) => ({ ...prev, quietHours: { start: prev.quietHours?.start ?? '21:00', end: e.target.value } }))}
                  />
                </Field>
              </div>
            )}
          </CardContent>
        </Card>
      </SettingsGroup>

      <SettingsGroup label="Minimum sepet tutarı" hint="Bu tutarın altındaki sepetlere mesaj gönderilmez.">
        <Card>
          <CardContent>
            <Field>
              <FieldLabel htmlFor="min-cart">Minimum sepet tutarı</FieldLabel>
              <Input
                id="min-cart"
                type="number"
                min={0}
                placeholder="Sınır yok"
                value={draft.minCartTotal ?? ''}
                onChange={(e) => setDraft((prev) => ({ ...prev, minCartTotal: nullableNumber(e.target.value) }))}
              />
              <FieldDescription>Boş bırakırsanız tüm sepetler takip edilir.</FieldDescription>
            </Field>
          </CardContent>
        </Card>
      </SettingsGroup>

      {dirty && problem && <Banner status="danger">{problem}</Banner>}

      <UnsavedBar
        open={dirty}
        position="sticky"
        saving={saving}
        saveLabel="Ayarları kaydet"
        onSave={() => void handleSave()}
        onDiscard={() => onDraftChange(null)}
      />
    </div>
  );
}
