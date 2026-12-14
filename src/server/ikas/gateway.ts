import { getIkas } from '@/helpers/api-helpers';
import { AuthTokenManager } from '@/models/auth-token/manager';
import {
  CampaignApplicablePriceEnum,
  CampaignTypeEnum,
  CheckoutRecoveryStatusEnum,
  CustomerEmailSubscriptionStatusesEnum,
} from '@/lib/ikas-client/generated/graphql';
import type { APIResult } from '@ikas/admin-api-client';
import type { ikasAdminGraphQLAPIClient } from '@/lib/ikas-client/generated/graphql';
import type { CustomerSnapshot } from '../recovery/eligibility';
import { mapCheckoutToAbandonedCart, mapCustomerToSnapshot, type AbandonedCart } from './mappers';

export type { AbandonedCart } from './mappers';

export class IkasGatewayError extends Error {}

export interface IkasGateway {
  /** recoveryStatus NOT_RECOVERED, lastActivityDate >= since. `AbandonedCart.id` is the ikas checkout id. */
  listAbandonedCarts(args: { since: Date; page: number; limit: number }): Promise<{ carts: AbandonedCart[]; hasNext: boolean }>;
  /** Of the given checkout ids, those ikas reports as RECOVERED. */
  listRecoveredCartIds(cartIds: string[]): Promise<string[]>;
  getCustomer(id: string): Promise<CustomerSnapshot | null>;
  /** updateCustomer smsSubscriptionStatus NOT_SUBSCRIBED. */
  setSmsUnsubscribed(customerId: string): Promise<void>;
  /** Returns the campaign id. */
  createDiscountCampaign(args: {
    title: string;
    type: 'RATIO' | 'FIXED_AMOUNT';
    value: number;
    minCartTotal: number | null;
    validityHours: number;
  }): Promise<string>;
  /** ikas has no per-coupon expiry; validity is set on the campaign (see couponValidityPeriodFromHours). */
  addCustomerCoupon(args: { campaignId: string; code: string; customerId: string }): Promise<void>;
  /** ikas store name (subdomain), or '' when ikas has none. */
  getStoreName(): Promise<string>;
  /** Default storefront domain as "https://domain", or null. */
  getStorefrontUrl(): Promise<string | null>;
  saveWebhooks(endpoint: string, scopes: string[]): Promise<void>;
  /** True when appSubscriptions holds a non-deleted entry for this authorizedAppId. */
  getLicenceActive(authorizedAppId: string): Promise<boolean>;
}

const ID_FILTER_CHUNK = 50;

/** The subset of the generated client the gateway uses; lets tests pass a fake. */
export type IkasClientLike = {
  queries: Pick<
    ikasAdminGraphQLAPIClient<unknown>['queries'],
    'listAbandonedCheckouts' | 'listCustomer' | 'listStorefront' | 'getMerchantLicence' | 'getMerchant'
  >;
  mutations: Pick<ikasAdminGraphQLAPIClient<unknown>['mutations'], 'updateCustomer' | 'createCampaign' | 'addCouponsToCampaign' | 'saveWebhooks'>;
};

/** UNVERIFIED: unit of couponValidityPeriod assumed to be days — verify on a test store. */
export function couponValidityPeriodFromHours(hours: number): number {
  return hours / 24;
}

/** Unwraps an ikas API result; never includes tokens in the message. */
function unwrap<T>(result: APIResult<Partial<T>>, operation: string): Partial<T> {
  if (!result.isSuccess || !result.data) {
    const detail = result.error ?? result.errors?.map((e) => e.message).join('; ') ?? 'unknown error';
    throw new IkasGatewayError(`ikas ${operation} failed: ${detail}`);
  }
  return result.data;
}

export async function createIkasGateway(authorizedAppId: string): Promise<IkasGateway> {
  const token = await AuthTokenManager.get(authorizedAppId);
  if (!token) throw new IkasGatewayError('ikas token not found for this store');
  return createIkasGatewayFromClient(getIkas(token));
}

export function createIkasGatewayFromClient(ikas: IkasClientLike): IkasGateway {
  return {
    async listAbandonedCarts({ since, page, limit }) {
      const data = unwrap(
        await ikas.queries.listAbandonedCheckouts({
          input: { recoveryStatus: CheckoutRecoveryStatusEnum.NOT_RECOVERED },
          lastActivityDate: { gte: since.getTime() },
          pagination: { page, limit },
        }),
        'listAbandonedCheckouts',
      ).listAbandonedCheckouts;
      if (!data) throw new IkasGatewayError('ikas listAbandonedCheckouts returned no data');
      const carts = data.data.map(mapCheckoutToAbandonedCart).filter((cart): cart is AbandonedCart => cart !== null);
      return { carts, hasNext: data.hasNext };
    },

    async listRecoveredCartIds(cartIds) {
      const recovered: string[] = [];
      for (let start = 0; start < cartIds.length; start += ID_FILTER_CHUNK) {
        const chunk = cartIds.slice(start, start + ID_FILTER_CHUNK);
        const data = unwrap(
          await ikas.queries.listAbandonedCheckouts({
            input: { recoveryStatus: CheckoutRecoveryStatusEnum.RECOVERED },
            id: { in: chunk },
            pagination: { page: 1, limit: ID_FILTER_CHUNK },
          }),
          'listAbandonedCheckouts',
        ).listAbandonedCheckouts;
        if (!data) throw new IkasGatewayError('ikas listAbandonedCheckouts returned no data');
        recovered.push(...data.data.map((node) => node.id));
      }
      return recovered;
    },

    async getCustomer(id) {
      const data = unwrap(await ikas.queries.listCustomer({ id: { eq: id } }), 'listCustomer').listCustomer;
      const node = data?.data[0];
      return node ? mapCustomerToSnapshot(node) : null;
    },

    async setSmsUnsubscribed(customerId) {
      unwrap(
        await ikas.mutations.updateCustomer({
          input: { id: customerId, smsSubscriptionStatus: CustomerEmailSubscriptionStatusesEnum.NOT_SUBSCRIBED },
        }),
        'updateCustomer',
      );
    },

    async createDiscountCampaign({ title, type, value, minCartTotal, validityHours }) {
      const data = unwrap(
        await ikas.mutations.createCampaign({
          input: {
            title,
            type: type === 'RATIO' ? CampaignTypeEnum.RATIO : CampaignTypeEnum.FIXED_AMOUNT,
            applicablePrice: CampaignApplicablePriceEnum.SELL_PRICE,
            hasCoupon: true,
            usageLimitPerCustomer: 1,
            canCombineWithOtherCampaigns: false,
            couponValidityPeriod: couponValidityPeriodFromHours(validityHours),
            // UNVERIFIED: assumes amount is the percentage for RATIO campaigns
            fixedDiscount: {
              amount: value,
              ...(minCartTotal !== null ? { isApplyByCartAmount: true, priceRange: { min: minCartTotal } } : {}),
            },
          },
        }),
        'createCampaign',
      ).createCampaign;
      if (!data?.id) throw new IkasGatewayError('ikas createCampaign returned no campaign id');
      return data.id;
    },

    async addCustomerCoupon({ campaignId, code, customerId }) {
      unwrap(
        await ikas.mutations.addCouponsToCampaign({
          input: {
            campaignId,
            coupons: [{ code, applicableCustomerId: customerId, usageLimit: 1, usageLimitPerCustomer: 1, canCombineWithOtherCampaigns: false }],
          },
        }),
        'addCouponsToCampaign',
      );
    },

    async getStoreName() {
      return unwrap(await ikas.queries.getMerchant(), 'getMerchant').getMerchant?.storeName ?? '';
    },

    async getStorefrontUrl() {
      const storefronts = unwrap(await ikas.queries.listStorefront(), 'listStorefront').listStorefront ?? [];
      const domains = storefronts.flatMap((storefront) => storefront.domains ?? []).filter((domain) => !domain.deleted && domain.name);
      const domain = domains.find((d) => d.isDefault) ?? domains[0];
      return domain ? `https://${domain.name}` : null;
    },

    async saveWebhooks(endpoint, scopes) {
      unwrap(await ikas.mutations.saveWebhooks({ input: { endpoint, scopes } }), 'saveWebhooks');
    },

    async getLicenceActive(appId) {
      const licence = unwrap(await ikas.queries.getMerchantLicence(), 'getMerchantLicence').getMerchantLicence;
      return (licence?.appSubscriptions ?? []).some((sub) => sub.authorizedAppId === appId && !sub.deleted);
    },
  };
}
