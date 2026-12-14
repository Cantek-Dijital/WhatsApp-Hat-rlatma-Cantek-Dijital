'use client';

import { EmptyState } from '@/components/ikas/empty-state';
import { Layout } from '@/components/ikas/layout';
import { StatCard } from '@/components/ikas/stat-card';
import type { OverviewStats } from '@/server/recovery/stats';
import { SetupChecklist, isSetupComplete } from './setup-checklist';
import type { FlowState } from './use-recovery-data';
import { formatMoney, formatNumber, type TabValue } from './recovery-format';
import type { ConnectionView, TemplateView } from '@/server/whatsapp/connection';

type Props = {
  overview: OverviewStats | null;
  failed: boolean;
  connection: ConnectionView;
  templates: TemplateView[];
  flow: FlowState;
  onRetry: () => void;
  onNavigate: (tab: TabValue) => void;
};

export function OverviewTab({ overview, failed, connection, templates, flow, onRetry, onNavigate }: Props) {
  const setupDone = isSetupComplete({ connection, templates, flow });

  return (
    <div className="flex flex-col gap-5">
      {!setupDone && <SetupChecklist connection={connection} templates={templates} flow={flow} onNavigate={onNavigate} />}

      {failed || !overview ? (
        <EmptyState
          status="danger"
          title="İstatistikler yüklenemedi"
          description="Son 30 günün özeti alınamadı. Bağlantınızı kontrol edip tekrar deneyin."
          onRetry={onRetry}
        />
      ) : (
        <>
          <p className="text-[13px] text-muted-foreground">Son 30 günün özeti</p>
          <Layout columns="third">
            <StatCard label="Yakalanan sepet" value={formatNumber(overview.capturedCarts)} />
            <StatCard label="Gönderilen mesaj" value={formatNumber(overview.messagesSent)} />
            <StatCard label="Kurtarılan sepet" value={formatNumber(overview.recoveredCarts)} />
            <StatCard label="Kurtarılan ciro" value={formatMoney(overview.recoveredRevenue, overview.currencyCode)} />
            <StatCard label="İndirim koduyla kurtarılan" value={formatNumber(overview.recoveredWithCoupon)} />
          </Layout>
        </>
      )}
    </div>
  );
}
