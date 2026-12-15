import { createHmac } from 'node:crypto';
import { serverConfig } from '../config';
import type { AppTemplateDefinition } from './templates';

const AUTH_CODES = new Set([190]);
const REQUEST_TIMEOUT_MS = 15000;
const TRANSIENT_CODES = new Set([4, 80007, 130429]);

export class MetaApiError extends Error {
  code: number | null;
  httpStatus: number | null;
  isAuthError: boolean;
  isTransient: boolean;

  constructor(message: string, opts: { code: number | null; httpStatus: number | null; networkError?: boolean }) {
    super(message);
    this.name = 'MetaApiError';
    this.code = opts.code;
    this.httpStatus = opts.httpStatus;
    this.isAuthError =
      (opts.code !== null && AUTH_CODES.has(opts.code)) || opts.httpStatus === 401 || opts.httpStatus === 403;
    this.isTransient =
      !this.isAuthError &&
      (opts.networkError === true ||
        (opts.httpStatus !== null && (opts.httpStatus >= 500 || opts.httpStatus === 429)) ||
        (opts.code !== null && TRANSIENT_CODES.has(opts.code)));
  }
}

/** Safe one-line description of a Meta failure: code plus message, with phone-like digit runs masked. */
export function metaErrorSummary(error: MetaApiError): string {
  const message = error.message.replace(/^Meta API error: /, '').replace(/\+?\d[\d\s-]{6,}\d/g, '[numara]');
  return error.code !== null ? `${message} (kod ${error.code})` : message;
}

export interface MetaClient {
  getPhoneNumber(): Promise<{ displayPhoneNumber: string; verifiedName: string; qualityRating: string | null }>;
  /** Subscribes this app to the WABA's webhooks; without it Meta sends no message/status notifications. */
  subscribeApp(): Promise<void>;
  sendTemplate(args: {
    to: string;
    name: string;
    language: string;
    bodyParams: string[];
    optOutPayload: string | null;
  }): Promise<{ messageId: string }>;
  sendText(args: { to: string; body: string }): Promise<{ messageId: string }>;
  createTemplate(def: AppTemplateDefinition): Promise<{ id: string; status: string }>;
  /** Replaces a rejected template's content; Meta sends it back to review. */
  updateTemplate(templateId: string, def: AppTemplateDefinition): Promise<void>;
  listTemplates(names: string[]): Promise<
    Array<{ id: string; name: string; language: string; status: string; rejectedReason: string | null }>
  >;
}

type Json = Record<string, unknown>;

function asRecord(v: unknown): Json | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : null;
}

function templateComponents(def: AppTemplateDefinition): unknown[] {
  return [
    { type: 'BODY', text: def.body, example: { body_text: [def.example] } },
    { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: def.quickReply }] },
  ];
}

export function createMetaClient(args: {
  phoneNumberId: string;
  wabaId: string;
  accessToken: string;
  /** When set, every call carries appsecret_proof (required by apps with "Require App Secret" on). */
  appSecret?: string | null;
  version?: string;
  fetchImpl?: typeof fetch;
}): MetaClient {
  const { phoneNumberId, wabaId, accessToken } = args;
  const base = `https://graph.facebook.com/${args.version ?? serverConfig.metaGraphApiVersion}`;
  const doFetch = args.fetchImpl ?? fetch;
  const appSecretProof = args.appSecret
    ? createHmac('sha256', args.appSecret).update(accessToken).digest('hex')
    : null;

  const scrub = (text: string) => (accessToken ? text.split(accessToken).join('[redacted]') : text);

  function withProof(url: string): string {
    if (!appSecretProof) return url;
    const u = new URL(url);
    u.searchParams.set('appsecret_proof', appSecretProof);
    return u.toString();
  }

  async function request(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Json> {
    let res: Response;
    try {
      res = await doFetch(withProof(path.startsWith('https://') ? path : `${base}${path}`), {
        method,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: {
          Authorization: `Bearer ${accessToken}`,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'network error';
      throw new MetaApiError(scrub(`Meta request failed: ${msg}`), { code: null, httpStatus: null, networkError: true });
    }

    let payload: Json | null = null;
    try {
      payload = asRecord(await res.json());
    } catch {
      payload = null;
    }

    if (!res.ok) {
      const err = asRecord(payload?.error);
      const code = typeof err?.code === 'number' ? err.code : null;
      const message = typeof err?.message === 'string' ? err.message : `HTTP ${res.status}`;
      throw new MetaApiError(scrub(`Meta API error: ${message}`), { code, httpStatus: res.status });
    }
    return payload ?? {};
  }

  function messageId(payload: Json): string {
    const messages = payload.messages;
    const first = Array.isArray(messages) ? asRecord(messages[0]) : null;
    if (typeof first?.id !== 'string') {
      throw new MetaApiError('Meta API returned no message id', { code: null, httpStatus: null });
    }
    return first.id;
  }

  return {
    async getPhoneNumber() {
      const p = await request('GET', `/${phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`);
      return {
        displayPhoneNumber: String(p.display_phone_number ?? ''),
        verifiedName: String(p.verified_name ?? ''),
        qualityRating: typeof p.quality_rating === 'string' ? p.quality_rating : null,
      };
    },

    async subscribeApp() {
      const p = await request('POST', `/${wabaId}/subscribed_apps`);
      if (p.success !== true) {
        throw new MetaApiError('Meta API error: app could not be subscribed to the WhatsApp account', {
          code: null,
          httpStatus: null,
        });
      }
    },

    async sendTemplate({ to, name, language, bodyParams, optOutPayload }) {
      const components: unknown[] = [
        { type: 'body', parameters: bodyParams.map((text) => ({ type: 'text', text })) },
      ];
      if (optOutPayload !== null) {
        components.push({
          type: 'button',
          sub_type: 'quick_reply',
          index: '0',
          parameters: [{ type: 'payload', payload: optOutPayload }],
        });
      }
      const p = await request('POST', `/${phoneNumberId}/messages`, {
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: { name, language: { code: language }, components },
      });
      return { messageId: messageId(p) };
    },

    async sendText({ to, body }) {
      const p = await request('POST', `/${phoneNumberId}/messages`, {
        messaging_product: 'whatsapp',
        to,
        type: 'text',
        text: { body },
      });
      return { messageId: messageId(p) };
    },

    async createTemplate(def) {
      const p = await request('POST', `/${wabaId}/message_templates`, {
        name: def.name,
        language: def.language,
        category: def.category,
        components: templateComponents(def),
      });
      return { id: String(p.id ?? ''), status: String(p.status ?? '') };
    },

    async updateTemplate(templateId, def) {
      const p = await request('POST', `/${encodeURIComponent(templateId)}`, {
        category: def.category,
        components: templateComponents(def),
      });
      if (p.success !== true) {
        throw new MetaApiError('Meta API error: template could not be updated', { code: null, httpStatus: null });
      }
    },

    async listTemplates(names) {
      const wanted = new Set(names);
      const out: Array<{ id: string; name: string; language: string; status: string; rejectedReason: string | null }> = [];
      let next: string | null = `/${wabaId}/message_templates?fields=id,name,language,status,rejected_reason&limit=200`;
      for (let page = 0; next && page < 20; page++) {
        const p: Json = await request('GET', next);
        for (const item of Array.isArray(p.data) ? p.data : []) {
          const t = asRecord(item);
          if (!t || typeof t.name !== 'string' || !wanted.has(t.name)) continue;
          out.push({
            id: String(t.id ?? ''),
            name: t.name,
            language: String(t.language ?? ''),
            status: String(t.status ?? ''),
            rejectedReason:
              typeof t.rejected_reason === 'string' && t.rejected_reason !== 'NONE' ? t.rejected_reason : null,
          });
        }
        const nextUrl = asRecord(p.paging)?.next;
        next = typeof nextUrl === 'string' && nextUrl.startsWith('https://graph.facebook.com/') ? nextUrl : null;
      }
      return out;
    },
  };
}
