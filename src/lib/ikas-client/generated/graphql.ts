import { BaseGraphQLAPIClient, BaseGraphQLAPIClientOptions, APIResult } from '@ikas/admin-api-client';

export enum CampaignApplicablePriceEnum {
  DISCOUNT_PRICE = "DISCOUNT_PRICE",
  SELL_PRICE = "SELL_PRICE"
}

export enum CampaignCreatedForEnum {
  ABANDONED_CHECKOUT = "ABANDONED_CHECKOUT",
  CART = "CART",
  CUSTOMER_REVIEW = "CUSTOMER_REVIEW",
  LOYALTY_SPEND = "LOYALTY_SPEND",
  MARKETING_CAMPAIGN = "MARKETING_CAMPAIGN"
}

export enum CampaignFilterTypeEnum {
  CATEGORY = "CATEGORY",
  DYNAMIC_CATEGORY = "DYNAMIC_CATEGORY",
  PRODUCT = "PRODUCT",
  PRODUCT_AND_VARIANT = "PRODUCT_AND_VARIANT",
  PRODUCT_BRAND = "PRODUCT_BRAND",
  PRODUCT_TAG = "PRODUCT_TAG",
  VARIANT = "VARIANT"
}

export enum CampaignGetYDiscountTypeEnum {
  AMOUNT = "AMOUNT",
  FIXED_PRODUCT_PRICE = "FIXED_PRODUCT_PRICE",
  RATIO = "RATIO"
}

export enum CampaignPeriodLimitScopeEnum {
  CALENDAR_MONTH = "CALENDAR_MONTH",
  CALENDAR_WEEK = "CALENDAR_WEEK",
  ROLLING_DAYS = "ROLLING_DAYS"
}

export enum CampaignTypeEnum {
  BUY_X_THEN_GET_Y = "BUY_X_THEN_GET_Y",
  FIXED_AMOUNT = "FIXED_AMOUNT",
  FREE_SHIPPING = "FREE_SHIPPING",
  RATIO = "RATIO"
}

export enum CheckoutRecoveryEmailStatusEnum {
  NOT_SENT = "NOT_SENT",
  SENT = "SENT"
}

export enum CheckoutRecoveryStatusEnum {
  NOT_RECOVERED = "NOT_RECOVERED",
  RECOVERED = "RECOVERED"
}

export enum CustomerAccountStatusEnum {
  ACTIVE_ACCOUNT = "ACTIVE_ACCOUNT",
  DEACTIVATED_ACCOUNT = "DEACTIVATED_ACCOUNT",
  DECLINED_ACCOUNT_INVITATION = "DECLINED_ACCOUNT_INVITATION",
  DISABLED_ACCOUNT = "DISABLED_ACCOUNT",
  INVITED_TO_CREATE_ACCOUNT = "INVITED_TO_CREATE_ACCOUNT"
}

export enum CustomerB2BStatusEnum {
  ACTIVE_ACCOUNT = "ACTIVE_ACCOUNT",
  DISABLED_ACCOUNT = "DISABLED_ACCOUNT",
  WAITING_FOR_APPROVAL = "WAITING_FOR_APPROVAL"
}

export enum CustomerEmailSubscriptionStatusesEnum {
  NOT_SUBSCRIBED = "NOT_SUBSCRIBED",
  PENDING_CONFIRMATION = "PENDING_CONFIRMATION",
  SUBSCRIBED = "SUBSCRIBED"
}

export enum CustomerGenderTypeEnum {
  FEMALE = "FEMALE",
  MALE = "MALE",
  OTHER = "OTHER"
}

export enum CustomerPriceListRuleFilterTypeEnum {
  CATEGORY = "CATEGORY",
  PRODUCT = "PRODUCT",
  PRODUCT_BRAND = "PRODUCT_BRAND",
  PRODUCT_TAG = "PRODUCT_TAG"
}

export enum CustomerPriceListRuleValueTypeEnum {
  DISCOUNT_AMOUNT = "DISCOUNT_AMOUNT",
  DISCOUNT_RATE = "DISCOUNT_RATE",
  FIXED_PRICE = "FIXED_PRICE"
}

export enum MerchantRegionEnum {
  AF = "AF",
  AN = "AN",
  AS = "AS",
  EU = "EU",
  OC = "OC",
  PL = "PL",
  TR = "TR",
  US = "US"
}

export enum SubscriptionCodeEnum {
  CUSTOM = "CUSTOM",
  EXTENSION = "EXTENSION",
  FREEMIUM = "FREEMIUM",
  GROW = "GROW",
  MARKETING_CORE = "MARKETING_CORE",
  MARKETING_EXPERT = "MARKETING_EXPERT",
  MARKETING_FREE = "MARKETING_FREE",
  MARKETING_MID = "MARKETING_MID",
  MARKETING_PRO = "MARKETING_PRO",
  ONE_TIME = "ONE_TIME",
  PREMIUM = "PREMIUM",
  SCALE = "SCALE",
  SCALE_PLUS = "SCALE_PLUS",
  START = "START",
  TRIAL = "TRIAL"
}

export enum SubscriptionPeriodEnum {
  MONTHLY = "MONTHLY",
  ONE_TIME = "ONE_TIME",
  YEARLY = "YEARLY"
}

export type AddCouponsToCampaignInput = {
  campaignId: string;
  coupons?: Array<AddCouponsToCampaignNewCouponInput>;
  generateCoupons?: GenerateCouponInput;
}

export type AddCouponsToCampaignNewCouponInput = {
  applicableCustomerId?: string;
  canCombineWithOtherCampaigns: boolean;
  code: string;
  usageLimit?: number;
  usageLimitPerCustomer?: number;
}

export type BuyXInput = {
  amount: number;
  applyByQuantity: boolean;
  filter: CampaignFilterInput;
  maxAmount?: number;
}

export type BuyXThenGetYInput = {
  buyX: BuyXInput;
  getY: GetYInput;
  maxUsagePerOrder?: number;
}

export type CampaignDateRangeFieldInput = {
  end?: number;
  start?: number;
}

export type CampaignFilterInput = {
  idList: Array<string>;
  type: CampaignFilterTypeEnum;
}

export type CampaignMinMaxRangeFieldInput = {
  max?: number;
  min?: number;
}

export type CampaignPeriodUsageLimitInput = {
  maxUsage: number;
  rollingDays?: number;
  scope: CampaignPeriodLimitScopeEnum;
}

export type CampaignTranslationInput = {
  locale: string;
  title?: string;
}

export type CreateCampaignInput = {
  applicableCustomerGroupIds?: Array<string>;
  applicableCustomerIds?: Array<string>;
  applicableCustomerSegmentIds?: Array<string>;
  applicablePrice: CampaignApplicablePriceEnum;
  applyCampaignToProductPrice?: boolean;
  buyXThenGetY?: BuyXThenGetYInput;
  canCombineWithOtherCampaigns: boolean;
  couponPrefix?: string;
  couponValidityPeriod?: number;
  createdFor?: CampaignCreatedForEnum;
  currencyCodes?: Array<string>;
  dateRange?: CampaignDateRangeFieldInput;
  fixedDiscount?: FixedDiscountInput;
  hasCoupon: boolean;
  includeDiscountedProducts?: boolean;
  isFreeShipping?: boolean;
  onlyUseCustomer?: boolean;
  periodUsageLimits?: Array<CampaignPeriodUsageLimitInput>;
  salesChannelIds?: Array<string>;
  tieredDiscount?: TieredDiscountInput;
  title: string;
  translations?: Array<CampaignTranslationInput>;
  type: CampaignTypeEnum;
  usageLimit?: number;
  usageLimitPerCustomer?: number;
}

export type CustomerAddressCityInput = {
  code?: string;
  id?: string;
  name: string;
}

export type CustomerAddressCountryInput = {
  code?: string;
  id?: string;
  iso2?: string;
  iso3?: string;
  name: string;
}

export type CustomerAddressDistrictInput = {
  code?: string;
  id?: string;
  name?: string;
}

export type CustomerAddressRegionInput = {
  id: string;
  name: string;
}

export type CustomerAddressStateInput = {
  code?: string;
  id?: string;
  name?: string;
}

export type CustomerGroupInput = {
  name: string;
}

export type CustomerPriceListRuleFilterInput = {
  type: CustomerPriceListRuleFilterTypeEnum;
  valueList: Array<string>;
}

export type CustomerTagInput = {
  name: string;
}

export type DateFilterInput = {
  eq?: number;
  gt?: number;
  gte?: number;
  in?: Array<number>;
  lt?: number;
  lte?: number;
  ne?: number;
  nin?: Array<number>;
}

export type FixedDiscountInput = {
  amount?: number;
  filters?: Array<CampaignFilterInput>;
  isApplyByCartAmount?: boolean;
  lineItemQuantityRange?: CampaignMinMaxRangeFieldInput;
  priceRange?: CampaignMinMaxRangeFieldInput;
  salesChannelAmounts?: Array<FixedDiscountSalesChannelAmountInput>;
  shouldMatchAllConditions?: boolean;
}

export type FixedDiscountSalesChannelAmountInput = {
  amount: number;
  salesChannelId: string;
}

export type GenerateCouponInput = {
  applicableCustomerId?: string;
  canCombineWithOtherCampaigns: boolean;
  prefix: string;
  quantity: number;
  usageLimit?: number;
  usageLimitPerCustomer?: number;
}

export type GetYInput = {
  amount: number;
  automaticallyAddItemToCart?: boolean;
  discountRatio: number;
  discountType?: CampaignGetYDiscountTypeEnum;
  filter: CampaignFilterInput;
}

export type ListAbandonedCartInput = {
  recoverEmailStatus?: CheckoutRecoveryEmailStatusEnum;
  recoveryStatus?: CheckoutRecoveryStatusEnum;
}

export type PaginationInput = {
  limit?: number;
  page?: number;
}

export type StringFilterInput = {
  eq?: string;
  in?: Array<string>;
  ne?: string;
  nin?: Array<string>;
}

export type TieredDiscountInput = {
  filters?: Array<CampaignFilterInput>;
  isApplyByCartAmount?: boolean;
  rules: Array<TieredDiscountRuleInput>;
  shouldMatchAllConditions?: boolean;
}

export type TieredDiscountRuleInput = {
  amount: number;
  lineItemQuantityRange?: CampaignMinMaxRangeFieldInput;
  priceRange?: CampaignMinMaxRangeFieldInput;
}

export type UpdateCustomerAddressInput = {
  addressLine1?: string;
  addressLine2?: string;
  city?: CustomerAddressCityInput;
  company?: string;
  country?: CustomerAddressCountryInput;
  district?: CustomerAddressDistrictInput;
  firstName?: string;
  id: string;
  identityNumber?: string;
  isDefault?: boolean;
  lastName?: string;
  phone?: string;
  postalCode?: string;
  region?: CustomerAddressRegionInput;
  state?: CustomerAddressStateInput;
  taxNumber?: string;
  taxOffice?: string;
  title?: string;
}

export type UpdateCustomerInput = {
  accountStatus?: CustomerAccountStatusEnum;
  addresses?: Array<UpdateCustomerAddressInput>;
  b2bStatus?: CustomerB2BStatusEnum;
  birthDate?: number;
  customerGroups?: Array<CustomerGroupInput>;
  email?: string;
  firstName?: string;
  fullName?: string;
  gender?: CustomerGenderTypeEnum;
  id: string;
  lastName?: string;
  note?: string;
  phone?: string;
  phoneSubscriptionStatus?: CustomerEmailSubscriptionStatusesEnum;
  preferredLanguage?: string;
  priceListId?: string;
  priceListRules?: Array<UpdateCustomerPriceListRuleInput>;
  smsSubscriptionStatus?: CustomerEmailSubscriptionStatusesEnum;
  subscriptionStatus?: CustomerEmailSubscriptionStatusesEnum;
  tags?: Array<CustomerTagInput>;
}

export type UpdateCustomerPriceListRuleInput = {
  filters?: Array<CustomerPriceListRuleFilterInput>;
  priceListId?: string;
  shouldMatchAllFilters?: boolean;
  value: number;
  valueType: CustomerPriceListRuleValueTypeEnum;
}

export type WebhookInput = {
  endpoint: string;
  salesChannelIds?: Array<string>;
  scopes: Array<string>;
}

export type GetMerchantQueryVariables = {}

export type GetMerchantQueryData = {
  id: string;
  email: string;
  storeName?: string;
}

export interface GetMerchantQuery {
  getMerchant: GetMerchantQueryData;
}

export type GetAuthorizedAppQueryVariables = {}

export type GetAuthorizedAppQueryData = {
  id: string;
  salesChannelId?: string;
}

export interface GetAuthorizedAppQuery {
  getAuthorizedApp: GetAuthorizedAppQueryData;
}

export type GetMerchantLicenceQueryVariables = {}

export type GetMerchantLicenceQueryData = {
  merchantId: string;
  activeSubscriptionCode: SubscriptionCodeEnum;
  period?: SubscriptionPeriodEnum;
  region: MerchantRegionEnum;
  fromDate?: number;
  toDate?: number;
  appSubscriptions?: Array<{
  id: string;
  name: string;
  storeAppId: string;
  storeAppListingSubscriptionId: string;
  storeAppListingSubscriptionKey: string;
  appPaymentKey?: string;
  merchantAppPaymentId?: string;
  authorizedAppId?: string;
  addedDate?: number;
  lastPaymentDate?: number;
  lastPaymentPrice: number;
  lastPaymentPriceWithTax: number;
  lastPaymentPeriod: SubscriptionPeriodEnum;
  lastPaymentPeriodInDays: number;
  lastPaymentDiscountRatio?: number;
  currencyCode?: string;
  currencySymbol?: string;
  deleted: boolean;
  createdAt?: number;
  updatedAt?: number;
}>;
}

export interface GetMerchantLicenceQuery {
  getMerchantLicence: GetMerchantLicenceQueryData;
}

export type ListAbandonedCheckoutsQueryVariables = {
  input: ListAbandonedCartInput;
  lastActivityDate?: DateFilterInput;
  id?: StringFilterInput;
  pagination?: PaginationInput;
}

export type ListAbandonedCheckoutsQueryData = {
  count: number;
  hasNext: boolean;
  limit: number;
  page: number;
  data: Array<{
  id: string;
  recoveryStatus?: CheckoutRecoveryStatusEnum;
  cart?: {
  customerId?: string;
  totalPrice: number;
  currencyCode?: string;
  itemCount: number;
  lastActivityDate: number;
  items: Array<{
  variant: {
  name: string;
};
}>;
};
}>;
}

export interface ListAbandonedCheckoutsQuery {
  listAbandonedCheckouts: ListAbandonedCheckoutsQueryData;
}

export type ListCustomerQueryVariables = {
  id?: StringFilterInput;
}

export type ListCustomerQueryData = {
  data: Array<{
  id: string;
  firstName: string;
  phone?: string;
  smsSubscriptionStatus?: CustomerEmailSubscriptionStatusesEnum;
}>;
}

export interface ListCustomerQuery {
  listCustomer: ListCustomerQueryData;
}

export type UpdateCustomerMutationVariables = {
  input: UpdateCustomerInput;
}

export type UpdateCustomerMutationData = {
  id: string;
  smsSubscriptionStatus?: CustomerEmailSubscriptionStatusesEnum;
}

export interface UpdateCustomerMutation {
  updateCustomer: UpdateCustomerMutationData;
}

export type CreateCampaignMutationVariables = {
  input: CreateCampaignInput;
}

export type CreateCampaignMutationData = {
  id: string;
}

export interface CreateCampaignMutation {
  createCampaign: CreateCampaignMutationData;
}

export type AddCouponsToCampaignMutationVariables = {
  input: AddCouponsToCampaignInput;
}

export type AddCouponsToCampaignMutationData = Array<{
  id: string;
  code: string;
}>

export interface AddCouponsToCampaignMutation {
  addCouponsToCampaign: AddCouponsToCampaignMutationData;
}

export type ListStorefrontQueryVariables = {}

export type ListStorefrontQueryData = Array<{
  id: string;
  domains?: Array<{
  name: string;
  isDefault?: boolean;
  deleted: boolean;
}>;
}>

export interface ListStorefrontQuery {
  listStorefront: ListStorefrontQueryData;
}

export type SaveWebhooksMutationVariables = {
  input: WebhookInput;
}

export type SaveWebhooksMutationData = Array<{
  id: string;
  scope: string;
}>

export interface SaveWebhooksMutation {
  saveWebhooks: SaveWebhooksMutationData;
}

export class GeneratedQueries {
  client: BaseGraphQLAPIClient<any>;

  constructor(client: BaseGraphQLAPIClient<any>) {
    this.client = client;
  }

  async getMerchant(): Promise<APIResult<Partial<GetMerchantQuery>>> {
    const query = `
  query getMerchant {
    getMerchant {
      id
      email
      storeName
    }
  }
`;
    return this.client.query<Partial<GetMerchantQuery>>({ query });
  }

  async getAuthorizedApp(): Promise<APIResult<Partial<GetAuthorizedAppQuery>>> {
    const query = `
  query getAuthorizedApp {
    getAuthorizedApp {
      id
      salesChannelId
    }
  }
`;
    return this.client.query<Partial<GetAuthorizedAppQuery>>({ query });
  }

  async getMerchantLicence(): Promise<APIResult<Partial<GetMerchantLicenceQuery>>> {
    const query = `
  query getMerchantLicence {
    getMerchantLicence {
      merchantId
      activeSubscriptionCode
      period
      region
      fromDate
      toDate
      appSubscriptions {
        id
        name
        storeAppId
        storeAppListingSubscriptionId
        storeAppListingSubscriptionKey
        appPaymentKey
        merchantAppPaymentId
        authorizedAppId
        addedDate
        lastPaymentDate
        lastPaymentPrice
        lastPaymentPriceWithTax
        lastPaymentPeriod
        lastPaymentPeriodInDays
        lastPaymentDiscountRatio
        currencyCode
        currencySymbol
        deleted
        createdAt
        updatedAt
      }
    }
  }
`;
    return this.client.query<Partial<GetMerchantLicenceQuery>>({ query });
  }

  async listAbandonedCheckouts(variables: ListAbandonedCheckoutsQueryVariables): Promise<APIResult<Partial<ListAbandonedCheckoutsQuery>>> {
    const query = `
  query listAbandonedCheckouts($input: ListAbandonedCartInput!, $lastActivityDate: DateFilterInput, $id: StringFilterInput, $pagination: PaginationInput) {
    listAbandonedCheckouts(input: $input, lastActivityDate: $lastActivityDate, id: $id, pagination: $pagination) {
      count
      hasNext
      limit
      page
      data {
        id
        recoveryStatus
        cart {
          customerId
          totalPrice
          currencyCode
          itemCount
          lastActivityDate
          items {
            variant {
              name
            }
          }
        }
      }
    }
  }
`;
    return this.client.query<Partial<ListAbandonedCheckoutsQuery>>({ query, variables });
  }

  async listCustomer(variables: ListCustomerQueryVariables): Promise<APIResult<Partial<ListCustomerQuery>>> {
    const query = `
  query listCustomer($id: StringFilterInput) {
    listCustomer(id: $id) {
      data {
        id
        firstName
        phone
        smsSubscriptionStatus
      }
    }
  }
`;
    return this.client.query<Partial<ListCustomerQuery>>({ query, variables });
  }

  async listStorefront(): Promise<APIResult<Partial<ListStorefrontQuery>>> {
    const query = `
  query listStorefront {
    listStorefront {
      id
      domains {
        name
        isDefault
        deleted
      }
    }
  }
`;
    return this.client.query<Partial<ListStorefrontQuery>>({ query });
  }
}

export class GeneratedMutations {
  client: BaseGraphQLAPIClient<any>;

  constructor(client: BaseGraphQLAPIClient<any>) {
    this.client = client;
  }

  async updateCustomer(variables: UpdateCustomerMutationVariables): Promise<APIResult<Partial<UpdateCustomerMutation>>> {
    const mutation = `
  mutation updateCustomer($input: UpdateCustomerInput!) {
    updateCustomer(input: $input) {
      id
      smsSubscriptionStatus
    }
  }
`;
    return this.client.mutate<Partial<UpdateCustomerMutation>>({ mutation, variables });
  }

  async createCampaign(variables: CreateCampaignMutationVariables): Promise<APIResult<Partial<CreateCampaignMutation>>> {
    const mutation = `
  mutation createCampaign($input: CreateCampaignInput!) {
    createCampaign(input: $input) {
      id
    }
  }
`;
    return this.client.mutate<Partial<CreateCampaignMutation>>({ mutation, variables });
  }

  async addCouponsToCampaign(variables: AddCouponsToCampaignMutationVariables): Promise<APIResult<Partial<AddCouponsToCampaignMutation>>> {
    const mutation = `
  mutation addCouponsToCampaign($input: AddCouponsToCampaignInput!) {
    addCouponsToCampaign(input: $input) {
      id
      code
    }
  }
`;
    return this.client.mutate<Partial<AddCouponsToCampaignMutation>>({ mutation, variables });
  }

  async saveWebhooks(variables: SaveWebhooksMutationVariables): Promise<APIResult<Partial<SaveWebhooksMutation>>> {
    const mutation = `
  mutation saveWebhooks($input: WebhookInput!) {
    saveWebhooks(input: $input) {
      id
      scope
    }
  }
`;
    return this.client.mutate<Partial<SaveWebhooksMutation>>({ mutation, variables });
  }
}

export class ikasAdminGraphQLAPIClient<TokenData> extends BaseGraphQLAPIClient<TokenData> {
  queries: GeneratedQueries;
  mutations: GeneratedMutations;

  constructor(options: BaseGraphQLAPIClientOptions<TokenData>) {
    super(options);
    this.queries = new GeneratedQueries(this);
    this.mutations = new GeneratedMutations(this);
  }
}
