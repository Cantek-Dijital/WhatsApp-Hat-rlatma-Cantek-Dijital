'use client';

import { Button } from '@/components/ui/button';
import { Launchpad, type LaunchpadStep } from '@/components/ikas/launchpad';
import type { ConnectionView, TemplateView } from '@/server/whatsapp/connection';
import { templatesApproved, type TabValue } from './recovery-format';
import type { FlowState } from './use-recovery-data';

type Props = {
  connection: ConnectionView;
  templates: TemplateView[];
  flow: FlowState;
  onNavigate: (tab: TabValue) => void;
};

export function isSetupComplete({ connection, templates, flow }: Omit<Props, 'onNavigate'>): boolean {
  return (
    connection.status === 'VERIFIED' &&
    connection.webhookVerified &&
    connection.hasAppSecret &&
    connection.webhookSigned &&
    templatesApproved(flow.data, templates) &&
    flow.ikasWebhookRegistered &&
    flow.enabled
  );
}

export function SetupChecklist({ connection, templates, flow, onNavigate }: Props) {
  // Only the current step gets the solid button; the rest stay outline.
  const go = (id: string, tab: TabValue, label: string) => (
    <Button size="sm" variant={id === currentId ? 'solid' : 'outline'} onClick={() => onNavigate(tab)}>
      {label}
    </Button>
  );

  const doneIds = {
    credentials: Boolean(connection.phoneNumberId && connection.wabaId && connection.accessTokenLast4),
    verify: connection.status === 'VERIFIED',
    webhook: connection.webhookVerified,
    signed: connection.hasAppSecret && connection.webhookSigned,
    templates: templatesApproved(flow.data, templates),
    ikasWebhook: flow.ikasWebhookRegistered,
    flow: flow.enabled,
  };
  const currentId = (Object.keys(doneIds) as Array<keyof typeof doneIds>).find((id) => !doneIds[id]);

  const steps: LaunchpadStep[] = [
    {
      id: 'credentials',
      label: 'WhatsApp bilgilerini girin',
      description: 'Telefon numarası kimliği, hesap kimliği ve kalıcı erişim anahtarını kaydedin.',
      eta: '~5 dk',
      status: doneIds.credentials ? 'done' : 'todo',
      actions: go('credentials', 'whatsapp', 'WhatsApp sekmesine git'),
    },
    {
      id: 'verify',
      label: 'Bağlantıyı doğrulayın',
      description: 'Bilgilerin Meta tarafında geçerli olduğunu doğrulayın.',
      eta: '~1 dk',
      requires: ['credentials'],
      status: doneIds.verify ? 'done' : 'todo',
      actions: go('verify', 'whatsapp', 'Bağlantıyı doğrula'),
    },
    {
      id: 'webhook',
      label: 'Webhook kurulumunu tamamlayın',
      description: 'Meta panelinde webhook adresini ve doğrulama anahtarını girip messages alanına abone olun.',
      eta: '~3 dk',
      requires: ['verify'],
      status: doneIds.webhook ? 'done' : 'todo',
      actions: go('webhook', 'whatsapp', 'Webhook bilgilerini gör'),
    },
    {
      id: 'signed',
      label: 'İmzalı Meta bildirimi alın',
      description:
        'App Secret’ı kaydedip kendi numaranıza bir test mesajı gönderin. Mesajın durum bildirimi imzalı geldiğinde müşterilerin “Bir daha gönderme” yanıtları da işlenebilir.',
      eta: '~1 dk',
      requires: ['webhook'],
      status: doneIds.signed ? 'done' : 'todo',
      actions: go('signed', 'whatsapp', 'Test mesajı gönder'),
    },
    {
      id: 'templates',
      label: 'Şablonlar onaylansın',
      description: 'Mesaj şablonlarını Meta’ya gönderin; onay genellikle kısa sürede gelir.',
      eta: 'Meta onayı',
      requires: ['verify'],
      status: doneIds.templates ? 'done' : 'todo',
      actions: go('templates', 'whatsapp', 'Şablonlara git'),
    },
    {
      id: 'ikasWebhook',
      label: 'Sipariş bildirimi (ikas webhook) kaydı',
      description: flow.ikasWebhookRegistered
        ? 'Sipariş veren müşterilere hatırlatma gönderilmez.'
        : 'ikas sipariş bildirimi kaydedilemedi; birkaç dakika içinde otomatik olarak tekrar denenecek. Sizin bir şey yapmanız gerekmez.',
      eta: 'Otomatik',
      status: doneIds.ikasWebhook ? 'done' : 'todo',
    },
    {
      id: 'flow',
      label: 'Akışı açın',
      description: 'Hatırlatma adımlarını kontrol edip akışı etkinleştirin.',
      eta: '~1 dk',
      requires: ['signed', 'templates', 'ikasWebhook'],
      status: doneIds.flow ? 'done' : 'todo',
      actions: go('flow', 'flow', 'Akış sekmesine git'),
    },
  ];

  return <Launchpad title="Kurulum" steps={steps} />;
}
