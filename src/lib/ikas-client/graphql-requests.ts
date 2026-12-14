import { gql } from 'graphql-request';

export const GET_MERCHANT = gql`
  query getMerchant {
    getMerchant {
      id
      email
      storeName
    }
  }
`;

export const GET_AUTHORIZED_APP = gql`
  query getAuthorizedApp {
    getAuthorizedApp {
      id
      salesChannelId
    }
  }
`;

export const GET_MERCHANT_LICENCE = gql`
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

export const LIST_ABANDONED_CHECKOUTS = gql`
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

export const LIST_CUSTOMER = gql`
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

export const UPDATE_CUSTOMER = gql`
  mutation updateCustomer($input: UpdateCustomerInput!) {
    updateCustomer(input: $input) {
      id
      smsSubscriptionStatus
    }
  }
`;

export const CREATE_CAMPAIGN = gql`
  mutation createCampaign($input: CreateCampaignInput!) {
    createCampaign(input: $input) {
      id
    }
  }
`;

export const ADD_COUPONS_TO_CAMPAIGN = gql`
  mutation addCouponsToCampaign($input: AddCouponsToCampaignInput!) {
    addCouponsToCampaign(input: $input) {
      id
      code
    }
  }
`;

export const LIST_STOREFRONT = gql`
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

export const SAVE_WEBHOOKS = gql`
  mutation saveWebhooks($input: WebhookInput!) {
    saveWebhooks(input: $input) {
      id
      scope
    }
  }
`;
