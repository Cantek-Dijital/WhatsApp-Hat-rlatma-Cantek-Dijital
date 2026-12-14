import axios from 'axios';
import { GetMerchantApiResponse } from '../app/api/ikas/get-merchant/route';
import { GetMerchantLicenceApiResponse } from '../app/api/ikas/get-merchant-licence/route';
import type { ConnectionView, TemplateView } from '../server/whatsapp/connection';
import type { FlowSettingsData } from '../server/recovery/settings';
import type { HistoryRow, OverviewStats } from '../server/recovery/stats';
import { ApiResponseType } from '../globals/constants';

export async function makePostRequest<T>({ url, data, token }: { url: string; data?: unknown; token?: string }) {
  return axios.post<ApiResponseType<T>>(url, data, {
    headers: token
      ? {
          Authorization: `JWT ${token}`,
        }
      : undefined,
  });
}

export async function makePutRequest<T>({ url, data, token }: { url: string; data?: unknown; token?: string }) {
  return axios.put<ApiResponseType<T>>(url, data, {
    headers: token
      ? {
          Authorization: `JWT ${token}`,
        }
      : undefined,
  });
}

export async function makeGetRequest<T>({ url, data, token }: { url: string; data?: unknown; token?: string }) {
  return axios.get<ApiResponseType<T>>(url, {
    params: data,
    headers: token
      ? {
          Authorization: `JWT ${token}`,
        }
      : undefined,
  });
}

// API requests object - frontend-backend bridge
export const ApiRequests = {
  ikas: {
    getMerchant: (token: string) => makeGetRequest<GetMerchantApiResponse>({ url: '/api/ikas/get-merchant', token }),
    getMerchantLicence: (token: string) =>
      makeGetRequest<GetMerchantLicenceApiResponse>({ url: '/api/ikas/get-merchant-licence', token }),
  },
  recovery: {
    getSettings: (token: string) =>
      makeGetRequest<{ enabled: boolean; data: FlowSettingsData; ikasWebhookRegistered: boolean }>({
        url: '/api/ikas/recovery/settings',
        token,
      }),
    saveSettings: (token: string, body: { enabled: boolean; data: FlowSettingsData }) =>
      makePutRequest<{ enabled: boolean; data: FlowSettingsData; ikasWebhookRegistered: boolean }>({
        url: '/api/ikas/recovery/settings',
        data: body,
        token,
      }),
    getWhatsApp: (token: string) => makeGetRequest<ConnectionView>({ url: '/api/ikas/recovery/whatsapp', token }),
    saveWhatsApp: (
      token: string,
      body: { phoneNumberId: string; wabaId: string; accessToken?: string; appSecret?: string },
    ) => makePutRequest<ConnectionView>({ url: '/api/ikas/recovery/whatsapp', data: body, token }),
    verifyWhatsApp: (token: string) =>
      makePostRequest<ConnectionView>({ url: '/api/ikas/recovery/whatsapp/verify', token }),
    sendTestMessage: (token: string, phone: string) =>
      makePostRequest<{ sent: boolean; template: string }>({
        url: '/api/ikas/recovery/whatsapp/test',
        data: { phone },
        token,
      }),
    getTemplates: (token: string) => makeGetRequest<TemplateView[]>({ url: '/api/ikas/recovery/templates', token }),
    submitTemplates: (token: string) => makePostRequest<TemplateView[]>({ url: '/api/ikas/recovery/templates', token }),
    getOverview: (token: string) => makeGetRequest<OverviewStats>({ url: '/api/ikas/recovery/overview', token }),
    getHistory: (token: string, page: number) =>
      makeGetRequest<{ rows: HistoryRow[]; hasNext: boolean }>({ url: '/api/ikas/recovery/history', data: { page }, token }),
  },
};
