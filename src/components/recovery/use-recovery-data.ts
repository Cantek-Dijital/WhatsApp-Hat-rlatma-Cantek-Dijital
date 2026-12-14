'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ApiRequests } from '@/lib/api-requests';
import type { FlowSettingsData } from '@/server/recovery/settings';
import type { OverviewStats } from '@/server/recovery/stats';
import type { ConnectionView, TemplateView } from '@/server/whatsapp/connection';

/** ikasWebhookRegistered: ikas accepted the order/created webhook (required before the flow can be enabled). */
export type FlowState = { enabled: boolean; data: FlowSettingsData; ikasWebhookRegistered: boolean };

export type RecoveryData = {
  status: 'loading' | 'ready' | 'error';
  flow: FlowState | null;
  connection: ConnectionView | null;
  templates: TemplateView[];
  templatesFailed: boolean;
  overview: OverviewStats | null;
  overviewFailed: boolean;
};

const INITIAL: RecoveryData = {
  status: 'loading',
  flow: null,
  connection: null,
  templates: [],
  templatesFailed: false,
  overview: null,
  overviewFailed: false,
};

async function fetchAll(token: string): Promise<RecoveryData> {
  const [flow, connection, templates, overview] = await Promise.allSettled([
    ApiRequests.recovery.getSettings(token),
    ApiRequests.recovery.getWhatsApp(token),
    ApiRequests.recovery.getTemplates(token),
    ApiRequests.recovery.getOverview(token),
  ]);

  const flowData = flow.status === 'fulfilled' ? flow.value.data?.data : undefined;
  const connectionData = connection.status === 'fulfilled' ? connection.value.data?.data : undefined;
  if (!flowData || !connectionData) return { ...INITIAL, status: 'error' };

  const templatesData = templates.status === 'fulfilled' ? templates.value.data?.data : undefined;
  const overviewData = overview.status === 'fulfilled' ? overview.value.data?.data : undefined;
  return {
    status: 'ready',
    flow: flowData,
    connection: connectionData,
    templates: templatesData ?? [],
    templatesFailed: !templatesData,
    overview: overviewData ?? null,
    overviewFailed: !overviewData,
  };
}

/** Loads everything the four tabs need. Settings and connection are required; the overview may fail on its own. */
export function useRecoveryData(token: string) {
  const [data, setData] = useState<RecoveryData>(INITIAL);

  // State is set only from the promise callback (react-hooks/set-state-in-effect).
  useEffect(() => {
    let cancelled = false;
    fetchAll(token).then((next) => {
      if (!cancelled) setData(next);
    });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const reload = useCallback(() => {
    setData(INITIAL);
    void fetchAll(token).then(setData);
  }, [token]);

  const patch = useCallback((next: Partial<RecoveryData>) => setData((prev) => ({ ...prev, ...next })), []);

  const retryTemplates = useCallback(() => {
    ApiRequests.recovery
      .getTemplates(token)
      .then((res) => {
        const list = res.data?.data;
        if (list) setData((prev) => ({ ...prev, templates: list, templatesFailed: false }));
        else toast.error('Şablon durumları yine alınamadı. Biraz sonra tekrar deneyin.');
      })
      .catch(() => toast.error('Şablon durumları yine alınamadı. Biraz sonra tekrar deneyin.'));
  }, [token]);

  return { data, reload, patch, retryTemplates };
}
