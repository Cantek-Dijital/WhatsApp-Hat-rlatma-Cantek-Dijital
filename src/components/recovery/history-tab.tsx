'use client';

import { useEffect, useRef, useState } from 'react';
import { EmptyState } from '@/components/ikas/empty-state';
import { RecordTable, type RecordTableColumn } from '@/components/ikas/record-table';
import { Badge, type BadgeStatus } from '@/components/ui/badge';
import { ApiRequests } from '@/lib/api-requests';
import type { HistoryRow } from '@/server/recovery/stats';
import { formatDateTime, formatMoney } from './recovery-format';

const SKIP_REASONS: Record<NonNullable<HistoryRow['skipReason']>, string> = {
  GUEST: 'Misafir',
  NO_PHONE: 'Telefon yok',
  NO_CONSENT: 'İzin yok',
  BELOW_MIN: 'Tutar altında',
  OPTED_OUT: 'Ret etti',
};

const CART_STATUS: Record<HistoryRow['status'], { label: string; status: BadgeStatus }> = {
  TRACKING: { label: 'Takipte', status: 'info' },
  SKIPPED: { label: 'Atlandı', status: 'neutral' },
  RECOVERED: { label: 'Kurtarıldı', status: 'success' },
  EXPIRED: { label: 'Süresi doldu', status: 'neutral' },
  SUPERSEDED: { label: 'Yenilendi', status: 'neutral' },
};

const STEP_STATUS: Record<HistoryRow['steps'][number]['status'], { label: string; status: BadgeStatus }> = {
  PENDING: { label: 'Bekliyor', status: 'neutral' },
  SENDING: { label: 'Gönderiliyor', status: 'info' },
  SENT: { label: 'Gönderildi', status: 'info' },
  DELIVERED: { label: 'İletildi', status: 'success' },
  READ: { label: 'Okundu', status: 'success' },
  FAILED: { label: 'Başarısız', status: 'danger' },
  CANCELLED: { label: 'İptal edildi', status: 'neutral' },
  SKIPPED_OVERDUE: { label: 'Gecikti, atlandı', status: 'warning' },
};

type State = { status: 'loading' | 'ready' | 'error'; page: number; rows: HistoryRow[]; hasNext: boolean };

const columns: RecordTableColumn<HistoryRow>[] = [
  {
    id: 'customer',
    header: 'Müşteri',
    cell: (row) => (
      <div className="flex flex-col">
        <span className="font-medium">{row.customerName ?? 'Müşteri'}</span>
        <span className="text-[13px] text-muted-foreground">{row.maskedPhone ?? 'Telefon yok'}</span>
      </div>
    ),
  },
  { id: 'total', header: 'Sepet tutarı', align: 'end', cell: (row) => formatMoney(row.totalPrice, row.currencyCode) },
  {
    id: 'status',
    header: 'Durum',
    cell: (row) => {
      const meta = CART_STATUS[row.status];
      return (
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge status={meta.status}>{meta.label}</Badge>
          {row.skipReason && <span className="text-[13px] text-muted-foreground">{SKIP_REASONS[row.skipReason]}</span>}
        </div>
      );
    },
  },
  {
    id: 'steps',
    header: 'Mesaj adımları',
    hideOnMobile: true,
    cell: (row) =>
      row.steps.length === 0 ? (
        <span className="text-muted-foreground">-</span>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {row.steps.map((step) => {
            const meta = STEP_STATUS[step.status];
            return (
              <Badge key={step.stepIndex} status={meta.status} size="sm" title={step.error ?? (step.sentAt ? formatDateTime(step.sentAt) : undefined)}>
                {step.stepIndex + 1}. adım: {meta.label}
              </Badge>
            );
          })}
        </div>
      ),
  },
  {
    id: 'coupon',
    header: 'İndirim kodu',
    hideOnMobile: true,
    cell: (row) => (row.couponCode ? <span className="font-mono text-[13px]">{row.couponCode}</span> : <span className="text-muted-foreground">-</span>),
  },
  { id: 'activity', header: 'Son hareket', hideOnMobile: true, cell: (row) => formatDateTime(row.lastActivityDate) },
];

async function fetchPage(token: string, page: number): Promise<Omit<State, 'rows' | 'hasNext'> & Partial<State>> {
  try {
    const res = await ApiRequests.recovery.getHistory(token, page);
    const data = res.data?.data;
    if (!data) return { status: 'error', page };
    return { status: 'ready', page, rows: data.rows, hasNext: data.hasNext };
  } catch {
    return { status: 'error', page };
  }
}

export function HistoryTab({ token }: { token: string }) {
  const [state, setState] = useState<State>({ status: 'loading', page: 1, rows: [], hasNext: false });

  // Only the newest request may update the table, so a slow earlier page cannot overwrite a later one.
  const latest = useRef(0);

  // State is set only from the promise callback (react-hooks/set-state-in-effect).
  useEffect(() => {
    let cancelled = false;
    const id = ++latest.current;
    fetchPage(token, 1).then((next) => {
      if (!cancelled && latest.current === id) setState((prev) => ({ ...prev, ...next }));
    });
    return () => {
      cancelled = true;
    };
  }, [token]);

  function goTo(page: number) {
    setState((prev) => ({ ...prev, status: 'loading', page }));
    const id = ++latest.current;
    void fetchPage(token, page).then((next) => {
      if (latest.current === id) setState((prev) => ({ ...prev, ...next }));
    });
  }

  return (
    <RecordTable
      label="Mesaj geçmişi"
      columns={columns}
      rows={state.rows}
      getRowId={(row) => row.cartId}
      loading={state.status === 'loading'}
      error={state.status === 'error' ? 'Mesaj geçmişi alınamadı. Bağlantınızı kontrol edip tekrar deneyin.' : undefined}
      onRetry={() => goTo(state.page)}
      emptyState={
        <EmptyState
          title="Henüz kayıt yok"
          description="Terk edilen bir sepet yakalandığında ve mesaj planlandığında burada görünür."
        />
      }
      pagination={{
        page: state.page,
        pageCount: state.hasNext ? state.page + 1 : state.page,
        onPageChange: goTo,
        summary: `Sayfa ${state.page}`,
      }}
    />
  );
}
