'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Banner } from '@/components/ikas/banner';
import { SettingsGroup } from '@/components/ikas/layout';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { ApiRequests } from '@/lib/api-requests';
import type { ConnectionView, TemplateView } from '@/server/whatsapp/connection';
import { TEMPLATE_LABELS, TEMPLATE_STATUS, apiErrorMessage } from './recovery-format';

/** Form values live in RecoveryPanel (memory only) so they survive tab switches. Secrets are never stored anywhere else. */
export type WhatsAppForm = {
  phoneNumberId: string;
  wabaId: string;
  accessToken: string;
  appSecret: string;
  testPhone: string;
};

export function whatsAppFormDefaults(connection: ConnectionView): WhatsAppForm {
  return {
    phoneNumberId: connection.phoneNumberId ?? '',
    wabaId: connection.wabaId ?? '',
    accessToken: '',
    appSecret: '',
    testPhone: '',
  };
}

type Props = {
  token: string;
  form: WhatsAppForm;
  /** null resets the form to the saved connection. */
  onFormChange: (form: WhatsAppForm | null) => void;
  connection: ConnectionView;
  templates: TemplateView[];
  onConnectionChange: (connection: ConnectionView) => void;
  onTemplatesChange: (templates: TemplateView[]) => void;
};

const GUIDE_STEPS = [
  'Meta Business’ta bir uygulama oluşturun.',
  'Uygulamaya WhatsApp ürününü ekleyin.',
  'Telefon Numarası Kimliği ve WhatsApp Business Hesap Kimliği’ni kopyalayın.',
  'Bir System User ile kalıcı erişim anahtarı üretin (whatsapp_business_messaging ve whatsapp_business_management izinleri).',
  'Webhook ayarlarına aşağıdaki adresi ve doğrulama anahtarını girin, messages alanına abone olun.',
  'Uygulama ayarlarından App Secret’ı kopyalayıp aşağıya girin.',
];

function CopyField({ id, label, value }: { id: string; label: string; value: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success(`${label} kopyalandı`);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Kopyalanamadı. Metni seçip elle kopyalayın.');
    }
  }

  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="flex gap-2">
        <Input id={id} readOnly value={value} className="font-mono text-[13px]" />
        <Button variant="outline" size="icon" aria-label={`${label} kopyala`} onClick={() => void copy()}>
          {copied ? <Check /> : <Copy />}
        </Button>
      </div>
    </Field>
  );
}

export function WhatsAppTab({ token, form, onFormChange, connection, templates, onConnectionChange, onTemplatesChange }: Props) {
  const { phoneNumberId, wabaId, accessToken, appSecret, testPhone } = form;
  const set = (patch: Partial<WhatsAppForm>) => onFormChange({ ...form, ...patch });
  const [busy, setBusy] = useState<null | 'save' | 'verify' | 'test' | 'submit' | 'refresh' | 'status'>(null);
  // Verification is what moves a saved connection out of NOT_CONNECTED, so it must be allowed once credentials exist.
  const credentialsSaved = Boolean(connection.phoneNumberId && connection.wabaId && connection.accessTokenLast4);

  async function run<T>(kind: NonNullable<typeof busy>, task: () => Promise<T>, failure: string): Promise<T | undefined> {
    setBusy(kind);
    try {
      return await task();
    } catch (error) {
      toast.error(`${failure} ${apiErrorMessage(error, 'Lütfen tekrar deneyin.')}`);
      return undefined;
    } finally {
      setBusy(null);
    }
  }

  async function handleSave() {
    const res = await run(
      'save',
      () =>
        ApiRequests.recovery.saveWhatsApp(token, {
          phoneNumberId: phoneNumberId.trim(),
          wabaId: wabaId.trim(),
          ...(accessToken.trim() ? { accessToken: accessToken.trim() } : {}),
          ...(appSecret.trim() ? { appSecret: appSecret.trim() } : {}),
        }),
      'Bağlantı bilgileri kaydedilemedi.',
    );
    const view = res?.data?.data;
    if (view) {
      onConnectionChange(view);
      onFormChange({ ...whatsAppFormDefaults(view), testPhone });
      toast.success('Bağlantı bilgileri kaydedildi');
    }
  }

  async function handleVerify() {
    const res = await run('verify', () => ApiRequests.recovery.verifyWhatsApp(token), 'Bağlantı doğrulanamadı.');
    const view = res?.data?.data;
    if (!view) return;
    onConnectionChange(view);
    if (view.status === 'VERIFIED') toast.success('WhatsApp bağlantısı doğrulandı');
    else toast.error(view.lastError ?? 'Bağlantı doğrulanamadı. Bilgileri kontrol edin.');
  }

  async function handleTest() {
    const res = await run('test', () => ApiRequests.recovery.sendTestMessage(token, testPhone), 'Test mesajı gönderilemedi.');
    if (res?.data?.data?.sent) {
      toast.success(
        connection.webhookSigned
          ? 'Test mesajı gönderildi'
          : 'Test mesajı gönderildi. Meta’nın imzalı durum bildirimi birkaç saniye içinde gelir; ardından webhook durumunu yenileyin.',
      );
    }
  }

  async function handleRefreshStatus() {
    const res = await run('status', () => ApiRequests.recovery.getWhatsApp(token), 'Webhook durumu alınamadı.');
    const view = res?.data?.data;
    if (view) onConnectionChange(view);
  }

  async function handleSubmitTemplates() {
    const res = await run('submit', () => ApiRequests.recovery.submitTemplates(token), 'Şablonlar Meta’ya gönderilemedi.');
    if (res?.data?.data) {
      onTemplatesChange(res.data.data);
      toast.success('Şablonlar Meta’ya gönderildi');
    }
  }

  async function handleRefreshTemplates() {
    const res = await run('refresh', () => ApiRequests.recovery.getTemplates(token), 'Şablon durumları alınamadı.');
    if (res?.data?.data) onTemplatesChange(res.data.data);
  }

  const verified = connection.status === 'VERIFIED';
  const signed = connection.hasAppSecret && connection.webhookSigned;
  const canSave = phoneNumberId.trim() !== '' && wabaId.trim() !== '' && (connection.accessTokenLast4 !== null || accessToken.trim() !== '');

  return (
    <div className="flex flex-col gap-6">
      {connection.status === 'ERROR' && (
        <Banner status="danger" title="WhatsApp bağlantısı çalışmıyor">
          {connection.lastError ?? 'Meta bağlantısı doğrulanamadı. Mesajlar gönderilemez; bilgileri kontrol edip yeniden doğrulayın.'}
        </Banner>
      )}

      <SettingsGroup label="Kurulum rehberi" hint="WhatsApp Business bilgilerini Meta’dan almak için bu adımları izleyin.">
        <Card>
          <CardContent>
            <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm">
              {GUIDE_STEPS.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </CardContent>
        </Card>
      </SettingsGroup>

      <SettingsGroup label="Bağlantı bilgileri" hint="Erişim anahtarı ve App Secret kaydedildikten sonra bir daha gösterilmez; değiştirmek için yenisini girin.">
        <Card>
          <CardContent className="flex flex-col gap-4">
            <Field>
              <FieldLabel htmlFor="wa-phone-id">Telefon Numarası Kimliği</FieldLabel>
              <Input id="wa-phone-id" value={phoneNumberId} onChange={(e) => set({ phoneNumberId: e.target.value })} inputMode="numeric" autoComplete="off" />
            </Field>
            <Field>
              <FieldLabel htmlFor="wa-waba-id">WhatsApp Business Hesap Kimliği</FieldLabel>
              <Input id="wa-waba-id" value={wabaId} onChange={(e) => set({ wabaId: e.target.value })} inputMode="numeric" autoComplete="off" />
            </Field>
            <Field>
              <FieldLabel htmlFor="wa-token">Kalıcı erişim anahtarı</FieldLabel>
              <Input
                id="wa-token"
                type="password"
                value={accessToken}
                onChange={(e) => set({ accessToken: e.target.value })}
                placeholder={connection.accessTokenLast4 ? `kayıtlı: ••••${connection.accessTokenLast4}` : 'Erişim anahtarını yapıştırın'}
                autoComplete="new-password"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="wa-secret">App Secret</FieldLabel>
              <Input
                id="wa-secret"
                type="password"
                value={appSecret}
                onChange={(e) => set({ appSecret: e.target.value })}
                placeholder={connection.hasAppSecret ? 'kayıtlı: ••••••••' : 'App Secret’ı yapıştırın'}
                autoComplete="new-password"
              />
              <FieldDescription>Webhook imzalarını doğrulamak için gereklidir.</FieldDescription>
            </Field>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm">
                <Badge status={verified ? 'success' : connection.status === 'ERROR' ? 'danger' : 'neutral'} dot>
                  {verified ? 'Doğrulandı' : connection.status === 'ERROR' ? 'Bağlantı hatası' : 'Doğrulanmadı'}
                </Badge>
                {verified && connection.displayName && <span className="text-muted-foreground">{connection.displayName}</span>}
              </div>
              <div className="flex gap-2">
                <Button variant="outline" disabled={busy !== null || !credentialsSaved} onClick={() => void handleVerify()}>
                  Bağlantıyı doğrula
                </Button>
                <Button disabled={busy !== null || !canSave} onClick={() => void handleSave()}>
                  Bilgileri kaydet
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </SettingsGroup>

      <SettingsGroup label="Webhook" hint="Meta panelinde Webhook ayarlarına bu iki değeri girin.">
        <Card>
          <CardContent className="flex flex-col gap-4">
            <CopyField id="wa-webhook-url" label="Webhook adresi" value={connection.webhookUrl} />
            <CopyField id="wa-verify-token" label="Doğrulama anahtarı" value={connection.verifyToken} />
            <div className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">Webhook durumu</span>
              <Badge status={connection.webhookVerified ? 'success' : 'warning'} dot>
                {connection.webhookVerified ? 'Doğrulandı' : 'Meta doğrulaması bekleniyor'}
              </Badge>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm">
                <span className="text-muted-foreground">İmzalı bildirim</span>
                <Badge status={signed ? 'success' : 'warning'} dot>
                  {signed ? 'Alındı' : connection.hasAppSecret ? 'Bekleniyor' : 'App Secret gerekli'}
                </Badge>
              </div>
              <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void handleRefreshStatus()}>
                Durumu yenile
              </Button>
            </div>
            {!signed && (
              <FieldDescription>
                Müşterinin “Bir daha gönderme” yanıtı yalnızca App Secret ile imzası doğrulanan bildirimlerle işlenir. Kendi
                numaranıza bir test mesajı gönderin: Meta’nın bu mesaj için gönderdiği durum bildirimi (gönderildi/iletildi)
                imzalı bir bildirim üretir. Bildirim gelmezse App Secret’ı kontrol edin. Bu adım tamamlanmadan akış açılamaz.
              </FieldDescription>
            )}
          </CardContent>
        </Card>
      </SettingsGroup>

      <SettingsGroup label="Test mesajı" hint="Bağlantının çalıştığını kendi numaranıza mesaj göndererek deneyin.">
        <Card>
          <CardContent>
            <Field>
              <FieldLabel htmlFor="wa-test-phone">Cep telefonu numarası</FieldLabel>
              <div className="flex gap-2">
                <Input id="wa-test-phone" value={testPhone} onChange={(e) => set({ testPhone: e.target.value })} placeholder="0532 123 45 67" inputMode="tel" />
                <Button variant="outline" disabled={busy !== null || !verified || testPhone.trim() === ''} onClick={() => void handleTest()}>
                  Test mesajı gönder
                </Button>
              </div>
              {!verified && <FieldDescription>Test mesajı için önce bağlantıyı doğrulayın.</FieldDescription>}
            </Field>
          </CardContent>
        </Card>
      </SettingsGroup>

      <SettingsGroup label="Mesaj şablonları" hint="Şablonlar Meta onayından geçtikten sonra akışta kullanılabilir.">
        <Card>
          <CardContent className="flex flex-col gap-4">
            <ul className="flex flex-col divide-y">
              {templates.map((template) => {
                const meta = TEMPLATE_STATUS[template.status];
                return (
                  <li key={template.name} className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-sm font-medium">{TEMPLATE_LABELS[template.name]}</span>
                      <Badge status={meta.status} dot>
                        {meta.label}
                      </Badge>
                    </div>
                    {template.status === 'REJECTED' && template.rejectedReason && (
                      <p className="text-[13px] text-muted-foreground">Ret nedeni: {template.rejectedReason}</p>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" disabled={busy !== null} onClick={() => void handleRefreshTemplates()}>
                Durumları yenile
              </Button>
              <Button disabled={busy !== null || !verified} onClick={() => void handleSubmitTemplates()}>
                Şablonları Meta’ya gönder
              </Button>
            </div>
          </CardContent>
        </Card>
      </SettingsGroup>
    </div>
  );
}
