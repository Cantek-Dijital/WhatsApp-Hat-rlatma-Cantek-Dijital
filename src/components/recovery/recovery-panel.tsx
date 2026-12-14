'use client';

import { useState } from 'react';
import { Banner } from '@/components/ikas/banner';
import { EmptyState } from '@/components/ikas/empty-state';
import { Page } from '@/components/ikas/page';
import { Button } from '@/components/ui/button';
import { Badge, type BadgeStatus } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { FlowTab } from './flow-tab';
import { HistoryTab } from './history-tab';
import { OverviewTab } from './overview-tab';
import type { TabValue } from './recovery-format';
import { useRecoveryData } from './use-recovery-data';
import { WhatsAppTab, whatsAppFormDefaults, type WhatsAppForm } from './whatsapp-tab';
import type { FlowSettingsData } from '@/server/recovery/settings';

function statusBadge(enabled: boolean, connectionStatus: string): { label: string; status: BadgeStatus } {
  if (connectionStatus === 'ERROR') return { label: 'Bağlantı hatası', status: 'danger' };
  if (enabled) return { label: 'Aktif', status: 'success' };
  return { label: 'Kapalı', status: 'neutral' };
}

/** Level 1 navigation (solid tabs) for the four merchant screens. No app name or logo: the ikas panel header shows it. */
export function RecoveryPanel({ token }: { token: string }) {
  const { data, reload, patch, retryTemplates } = useRecoveryData(token);
  const [tab, setTab] = useState<TabValue>('overview');
  // Unsaved edits are kept here (memory only) because inactive tab panels unmount.
  const [flowDraft, setFlowDraft] = useState<FlowSettingsData | null>(null);
  const [whatsAppForm, setWhatsAppForm] = useState<WhatsAppForm | null>(null);

  if (data.status === 'loading') {
    return (
      <Page width="wide">
        <Skeleton className="h-9 w-96 max-w-full" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </Page>
    );
  }

  if (data.status === 'error' || !data.flow || !data.connection) {
    return (
      <Page width="wide">
        <EmptyState
          status="danger"
          title="Panel yüklenemedi"
          description="Ayarlarınız alınamadı, hiçbir değişiklik yapılmadı. Bağlantınızı kontrol edip tekrar deneyin."
          onRetry={reload}
        />
      </Page>
    );
  }

  const { flow, connection, templates } = data;
  const badge = statusBadge(flow.enabled, connection.status);

  return (
    <Page width="wide">
      {data.templatesFailed && (
        <Banner
          status="warning"
          title="Şablon durumları alınamadı"
          actions={
            <Button size="sm" variant="outline" onClick={retryTemplates}>
              Tekrar dene
            </Button>
          }
        >
          Şablonların onay durumu bilinmiyor; akışı açmadan önce yeniden deneyin.
        </Banner>
      )}
      <Tabs value={tab} onValueChange={(value) => setTab(value as TabValue)}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList>
            <TabsTrigger value="overview">Genel Bakış</TabsTrigger>
            <TabsTrigger value="flow">Akış</TabsTrigger>
            <TabsTrigger value="whatsapp">WhatsApp</TabsTrigger>
            <TabsTrigger value="history">Mesaj Geçmişi</TabsTrigger>
          </TabsList>
          <Badge status={badge.status} dot>
            {badge.label}
          </Badge>
        </div>

        <TabsContent value="overview" className="mt-5">
          <OverviewTab
            overview={data.overview}
            failed={data.overviewFailed}
            connection={connection}
            templates={templates}
            flow={flow}
            onRetry={reload}
            onNavigate={setTab}
          />
        </TabsContent>
        <TabsContent value="flow" className="mt-5">
          <FlowTab
            token={token}
            flow={flow}
            templates={templates}
            draft={flowDraft ?? flow.data}
            onDraftChange={setFlowDraft}
            onSaved={(next) => {
              patch({ flow: next });
              setFlowDraft(null);
            }}
          />
        </TabsContent>
        <TabsContent value="whatsapp" className="mt-5">
          <WhatsAppTab
            token={token}
            form={whatsAppForm ?? whatsAppFormDefaults(connection)}
            onFormChange={setWhatsAppForm}
            connection={connection}
            templates={templates}
            onConnectionChange={(next) => patch({ connection: next })}
            onTemplatesChange={(next) => patch({ templates: next, templatesFailed: false })}
          />
        </TabsContent>
        <TabsContent value="history" className="mt-5">
          <HistoryTab token={token} />
        </TabsContent>
      </Tabs>
    </Page>
  );
}
