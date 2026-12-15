import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createMetaClient, MetaApiError, metaErrorSummary } from './meta-client';
import { APP_TEMPLATES } from './templates';

const TOKEN = 'EAAG-super-secret-token';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function makeClient(fetchImpl: typeof fetch) {
  return createMetaClient({ phoneNumberId: 'PN1', wabaId: 'WABA1', accessToken: TOKEN, fetchImpl });
}

describe('sendTemplate', () => {
  it('posts the template with body params and the opt-out quick reply', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { messages: [{ id: 'wamid.1' }] }));
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    const res = await client.sendTemplate({
      to: '+905321234567',
      name: 'sepet_hatirlatma_1',
      language: 'tr',
      bodyParams: ['Ayşe', 'Mağaza', 'Ürün', 'https://x.test'],
      optOutPayload: 'OPT_OUT',
    });
    expect(res).toEqual({ messageId: 'wamid.1' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://graph.facebook.com/v23.0/PN1/messages');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
    const body = JSON.parse(init.body as string);
    expect(body.messaging_product).toBe('whatsapp');
    expect(body.template.name).toBe('sepet_hatirlatma_1');
    expect(body.template.language.code).toBe('tr');
    expect(body.template.components).toEqual([
      {
        type: 'body',
        parameters: ['Ayşe', 'Mağaza', 'Ürün', 'https://x.test'].map((text) => ({ type: 'text', text })),
      },
      { type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: 'OPT_OUT' }] },
    ]);
  });

  it('omits the button component when optOutPayload is null', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { messages: [{ id: 'wamid.2' }] }));
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    await client.sendTemplate({ to: '+90', name: 'n', language: 'tr', bodyParams: ['a'], optOutPayload: null });
    const body = JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.template.components).toHaveLength(1);
    expect(body.template.components[0].type).toBe('body');
  });

  it('honours a version override', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { messages: [{ id: 'w' }] }));
    const client = createMetaClient({
      phoneNumberId: 'PN1',
      wabaId: 'W',
      accessToken: TOKEN,
      version: 'v25.0',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await client.sendText({ to: '+90', body: 'hi' });
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toBe('https://graph.facebook.com/v25.0/PN1/messages');
  });
});

describe('metaErrorSummary', () => {
  it('keeps the Meta message and code', () => {
    const e = new MetaApiError('Meta API error: (#132001) Template name does not exist in the translation', { code: 132001, httpStatus: 404 });
    expect(metaErrorSummary(e)).toBe('(#132001) Template name does not exist in the translation (kod 132001)');
  });

  it('masks phone numbers', () => {
    const e = new MetaApiError('Meta API error: Recipient +90 532 123 45 67 not allowed', { code: 131030, httpStatus: 400 });
    expect(metaErrorSummary(e)).toBe('Recipient [numara] not allowed (kod 131030)');
  });
});

describe('updateTemplate', () => {
  it('posts the current content to the template id', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { success: true }));
    await makeClient(fetchImpl as unknown as typeof fetch).updateTemplate('R2', APP_TEMPLATES.sepet_hatirlatma_2);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://graph.facebook.com/v23.0/R2');
    expect(init.method).toBe('POST');
    const body = JSON.parse(init.body as string);
    expect(body.category).toBe('MARKETING');
    expect(body.components[0]).toEqual({
      type: 'BODY',
      text: APP_TEMPLATES.sepet_hatirlatma_2.body,
      example: { body_text: [APP_TEMPLATES.sepet_hatirlatma_2.example] },
    });
  });

  it('throws when Meta does not confirm the update', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { success: false }));
    await expect(
      makeClient(fetchImpl as unknown as typeof fetch).updateTemplate('R2', APP_TEMPLATES.sepet_hatirlatma_2),
    ).rejects.toBeInstanceOf(MetaApiError);
  });
});

describe('subscribeApp', () => {
  it('posts to the WABA subscribed_apps edge', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { success: true }));
    await makeClient(fetchImpl as unknown as typeof fetch).subscribeApp();
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://graph.facebook.com/v23.0/WABA1/subscribed_apps');
    expect(init.method).toBe('POST');
  });

  it('throws when Meta does not confirm the subscription', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { success: false }));
    await expect(makeClient(fetchImpl as unknown as typeof fetch).subscribeApp()).rejects.toBeInstanceOf(MetaApiError);
  });
});

describe('appsecret_proof', () => {
  const APP_SECRET = 'app-secret-value';
  const PROOF = createHmac('sha256', APP_SECRET).update(TOKEN).digest('hex');

  function clientWithSecret(fetchImpl: typeof fetch, appSecret: string | null) {
    return createMetaClient({ phoneNumberId: 'PN1', wabaId: 'WABA1', accessToken: TOKEN, appSecret, fetchImpl });
  }

  it('adds the HMAC-SHA256 proof of the token to every call when an app secret is set', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { display_phone_number: '+90', verified_name: 'M' }));
    await clientWithSecret(fetchImpl as unknown as typeof fetch, APP_SECRET).getPhoneNumber();
    const url = new URL((fetchImpl.mock.calls[0] as unknown as [string])[0]);
    expect(url.pathname).toBe('/v23.0/PN1');
    expect(url.searchParams.get('fields')).toBe('display_phone_number,verified_name,quality_rating');
    expect(url.searchParams.get('appsecret_proof')).toBe(PROOF);
  });

  it('adds the proof to POST calls and keeps it single on paging urls', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, { messages: [{ id: 'w' }] }))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          data: [],
          paging: { next: `https://graph.facebook.com/v23.0/WABA1/message_templates?after=x&appsecret_proof=${PROOF}` },
        }),
      )
      .mockResolvedValueOnce(jsonResponse(200, { data: [] }));
    const client = clientWithSecret(fetchImpl as unknown as typeof fetch, APP_SECRET);
    await client.sendText({ to: '+90', body: 'hi' });
    await client.listTemplates(['x']);
    const urls = fetchImpl.mock.calls.map((c) => new URL(c[0] as string));
    expect(urls[0].searchParams.get('appsecret_proof')).toBe(PROOF);
    expect(urls[2].searchParams.getAll('appsecret_proof')).toEqual([PROOF]);
  });

  it('sends no proof without an app secret', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { messages: [{ id: 'w' }] }));
    await clientWithSecret(fetchImpl as unknown as typeof fetch, null).sendText({ to: '+90', body: 'hi' });
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toBe('https://graph.facebook.com/v23.0/PN1/messages');
  });
});

describe('error classification', () => {
  async function failure(fetchImpl: typeof fetch): Promise<MetaApiError> {
    const client = makeClient(fetchImpl);
    try {
      await client.sendText({ to: '+90', body: 'x' });
    } catch (e) {
      return e as MetaApiError;
    }
    throw new Error('expected failure');
  }

  it('code 190 + 401 is an auth error, not transient', async () => {
    const err = await failure((async () =>
      jsonResponse(401, { error: { code: 190, message: 'Invalid OAuth access token' } })) as unknown as typeof fetch);
    expect(err).toBeInstanceOf(MetaApiError);
    expect(err.isAuthError).toBe(true);
    expect(err.isTransient).toBe(false);
    expect(err.code).toBe(190);
    expect(err.httpStatus).toBe(401);
  });

  it('503 is transient', async () => {
    const err = await failure((async () => jsonResponse(503, { error: { message: 'down' } })) as unknown as typeof fetch);
    expect(err.isTransient).toBe(true);
    expect(err.isAuthError).toBe(false);
  });

  it('rate-limit codes are transient', async () => {
    for (const code of [4, 80007, 130429]) {
      const err = await failure((async () => jsonResponse(400, { error: { code, message: 'rl' } })) as unknown as typeof fetch);
      expect(err.isTransient).toBe(true);
    }
  });

  it('code 131026 is neither auth nor transient', async () => {
    const err = await failure((async () =>
      jsonResponse(400, { error: { code: 131026, message: 'Message undeliverable' } })) as unknown as typeof fetch);
    expect(err.isAuthError).toBe(false);
    expect(err.isTransient).toBe(false);
    expect(err.code).toBe(131026);
  });

  it('403 is an auth error', async () => {
    const err = await failure((async () => jsonResponse(403, { error: { message: 'forbidden' } })) as unknown as typeof fetch);
    expect(err.isAuthError).toBe(true);
    expect(err.isTransient).toBe(false);
  });

  it('429 is transient', async () => {
    const err = await failure((async () => jsonResponse(429, { error: { message: 'slow' } })) as unknown as typeof fetch);
    expect(err.isTransient).toBe(true);
  });

  it('a 200 without message id is a typed error', async () => {
    const err = await failure((async () => jsonResponse(200, {})) as unknown as typeof fetch);
    expect(err).toBeInstanceOf(MetaApiError);
  });

  it('timeouts are transient and requests carry an abort signal', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new DOMException('timed out', 'TimeoutError');
    });
    const err = await failure(fetchImpl as unknown as typeof fetch);
    expect(err.isTransient).toBe(true);
    expect((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].signal).toBeInstanceOf(AbortSignal);
  });

  it('a rejected fetch is transient', async () => {
    const err = await failure((async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch);
    expect(err.isTransient).toBe(true);
    expect(err.httpStatus).toBeNull();
    expect(err.code).toBeNull();
  });

  it('never leaks the access token in messages', async () => {
    const e1 = await failure((async () =>
      jsonResponse(401, { error: { code: 190, message: `Token ${TOKEN} is invalid` } })) as unknown as typeof fetch);
    const e2 = await failure((async () => {
      throw new Error(`connect failed for Bearer ${TOKEN}`);
    }) as unknown as typeof fetch);
    expect(e1.message).not.toContain(TOKEN);
    expect(e2.message).not.toContain(TOKEN);
  });
});

describe('createTemplate / listTemplates / getPhoneNumber', () => {
  it('createTemplate posts BODY and QUICK_REPLY button components', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { id: 'T1', status: 'PENDING' }));
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    const def = APP_TEMPLATES.sepet_indirim;
    const res = await client.createTemplate(def);
    expect(res).toEqual({ id: 'T1', status: 'PENDING' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://graph.facebook.com/v23.0/WABA1/message_templates');
    const body = JSON.parse(init.body as string);
    expect(body.name).toBe('sepet_indirim');
    expect(body.language).toBe('tr');
    expect(body.category).toBe('MARKETING');
    expect(body.components).toEqual([
      { type: 'BODY', text: def.body, example: { body_text: [def.example] } },
      { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Bir daha gönderme' }] },
    ]);
  });

  it('listTemplates maps and filters by name', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(200, {
        data: [
          { id: '1', name: 'sepet_indirim', language: 'tr', status: 'REJECTED', rejected_reason: 'INVALID_FORMAT' },
          { id: '2', name: 'other', language: 'tr', status: 'APPROVED' },
          { id: '3', name: 'sepet_hatirlatma_1', language: 'tr', status: 'APPROVED' },
        ],
      }),
    );
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    const res = await client.listTemplates(['sepet_indirim', 'sepet_hatirlatma_1']);
    expect(res).toEqual([
      { id: '1', name: 'sepet_indirim', language: 'tr', status: 'REJECTED', rejectedReason: 'INVALID_FORMAT' },
      { id: '3', name: 'sepet_hatirlatma_1', language: 'tr', status: 'APPROVED', rejectedReason: null },
    ]);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('https://graph.facebook.com/v23.0/WABA1/message_templates?');
    expect(init.method).toBe('GET');
  });

  it('listTemplates follows paging.next and maps NONE to null', async () => {
    const next = 'https://graph.facebook.com/v23.0/WABA1/message_templates?after=abc';
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(200, { data: [{ id: '1', name: 'x', language: 'tr', status: 'APPROVED' }], paging: { next } }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, {
          data: [{ id: '2', name: 'sepet_indirim', language: 'tr', status: 'APPROVED', rejected_reason: 'NONE' }],
        }),
      );
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    const res = await client.listTemplates(['sepet_indirim']);
    expect(res).toEqual([{ id: '2', name: 'sepet_indirim', language: 'tr', status: 'APPROVED', rejectedReason: null }]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect((fetchImpl.mock.calls[1] as unknown as [string])[0]).toBe(next);
  });

  it('getPhoneNumber maps fields', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(200, { display_phone_number: '+90 532 123 45 67', verified_name: 'Shop', quality_rating: 'GREEN' }),
    );
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    expect(await client.getPhoneNumber()).toEqual({
      displayPhoneNumber: '+90 532 123 45 67',
      verifiedName: 'Shop',
      qualityRating: 'GREEN',
    });
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toContain('https://graph.facebook.com/v23.0/PN1?fields=');
  });
});
