'use client';

import { Button } from '@/components/ui/button';
import { Launchpad, type LaunchpadStep } from '@/components/ikas/launchpad';
import type { FlowSettingsData } from '@/server/recovery/settings';
import type { ConnectionView, TemplateView } from '@/server/whatsapp/connection';
import { templatesApproved, type TabValue } from './recovery-format';

type Props = {
  connection: ConnectionView;
  templates: TemplateView[];
  flow: { enabled: boolean; data: FlowSettingsData };
  onNavigate: (tab: TabValue) => void;
};

export function isSetupComplete({ connection, templates, flow }: Omit<Props, 'onNavigate'>): boolean {
  return (
    connection.status === 'VERIFIED' &&
    connection.webhookVerified &&
    templatesApproved(flow.data, templates) &&
    flow.enabled
  );
}

export function SetupChecklist({ connection, templates, flow, onNavigate }: Props) {
  const go = (tab: TabValue, label: string) => (
    <Button size="sm" onClick={() => onNavigate(tab)}>
      {label}
    </Button>
  );

  const steps: LaunchpadStep[] = [
    {
      id: 'credentials',
      label: 'WhatsApp bilgilerini girin',
      description: 'Telefon numarası kimliği, hesap kimliği ve kalıcı erişim anahtarını kaydedin.',
      eta: '~5 dk',
      status: connection.phoneNumberId && connection.wabaId && connection.accessTokenLast4 ? 'done' : 'todo',
      actions: go('whatsapp', 'WhatsApp sekmesine git'),
    },
    {
      id: 'verify',
      label: 'Bağlantıyı doğrulayın',
      description: 'Bilgilerin Meta tarafında geçerli olduğunu doğrulayın.',
      eta: '~1 dk',
      requires: ['credentials'],
      status: connection.status === 'VERIFIED' ? 'done' : 'todo',
      actions: go('whatsapp', 'Bağlantıyı doğrula'),
    },
    {
      id: 'webhook',
      label: 'Webhook kurulumunu tamamlayın',
      description: 'Meta panelinde webhook adresini ve doğrulama anahtarını girip messages alanına abone olun.',
      eta: '~3 dk',
      requires: ['verify'],
      status: connection.webhookVerified ? 'done' : 'todo',
      actions: go('whatsapp', 'Webhook bilgilerini gör'),
    },
    {
      id: 'templates',
      label: 'Şablonlar onaylansın',
      description: 'Mesaj şablonlarını Meta’ya gönderin; onay genellikle kısa sürede gelir.',
      eta: 'Meta onayı',
      requires: ['verify'],
      status: templatesApproved(flow.data, templates) ? 'done' : 'todo',
      actions: go('whatsapp', 'Şablonlara git'),
    },
    {
      id: 'flow',
      label: 'Akışı açın',
      description: 'Hatırlatma adımlarını kontrol edip akışı etkinleştirin.',
      eta: '~1 dk',
      requires: ['webhook', 'templates'],
      status: flow.enabled ? 'done' : 'todo',
      actions: go('flow', 'Akış sekmesine git'),
    },
  ];

  return <Launchpad title="Kurulum" steps={steps} />;
}
