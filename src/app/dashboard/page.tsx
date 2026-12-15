'use client';

import { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { TokenHelpers } from '@/helpers/token-helpers';
import { ApiRequests } from '@/lib/api-requests';
import { MerchantAppSubscription } from '@/types/subscription';
import { AppBridgeHelper } from '@ikas/app-helpers';
import Loading from '@/components/Loading';
import { EmptyState } from '@/components/ikas/empty-state';
import { RecoveryPanel } from '@/components/recovery/recovery-panel';

function findActiveAppSubscription(
  subscriptions: MerchantAppSubscription[] | null | undefined
): MerchantAppSubscription | null {
  if (!subscriptions) return null;
  return subscriptions.find((s) => !s.deleted) ?? null;
}

export default function DashboardPage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  /**
   * Checks subscription status via the merchant licence and redirects if none is active.
   */
  const checkSubscription = useCallback(
    async (currentToken: string) => {
      try {
        const res = await ApiRequests.ikas.getMerchantLicence(currentToken);
        if (res.status === 200 && res.data?.data?.licence) {
          if (res.data.data.licenceBypassed) return true;
          const subscription = findActiveAppSubscription(res.data.data.licence.appSubscriptions);
          if (!subscription) {
            router.push('/subscription');
            return false;
          }
          return true;
        }
      } catch (error) {
        console.error('Error checking subscription:', error);
      }
      return true; // Allow access on error to avoid blocking
    },
    [router]
  );

  // Close loader on mount
  useEffect(() => {
    AppBridgeHelper.closeLoader();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let redirecting = false;

    TokenHelpers.getTokenForIframeApp()
      .then(async (fetchedToken) => {
        if (cancelled) return;
        if (!fetchedToken) return;
        if (await checkSubscription(fetchedToken)) {
          if (!cancelled) setToken(fetchedToken);
        } else {
          // Redirecting to /subscription: stay in the loading state, no false error screen.
          redirecting = true;
        }
      })
      .catch((error) => console.error('Error initializing dashboard:', error))
      .finally(() => {
        if (!cancelled && !redirecting) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [checkSubscription]);

  if (isLoading) {
    return <Loading />;
  }

  if (!token) {
    return (
      <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">
        <EmptyState
          status="danger"
          title="Oturum doğrulanamadı"
          description="Panel yüklenemedi. Uygulamayı ikas yönetim panelinden açtığınızdan emin olup sayfayı yenileyin."
          onRetry={() => window.location.reload()}
        />
      </div>
    );
  }

  return <RecoveryPanel token={token} />;
}
