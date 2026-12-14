# WhatsApp Sepet Hatırlatma — Uygulama Planı

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ikas mağazalarının terk edilmiş sepetlerine, mağazanın kendi WhatsApp Business numarasından kademeli
hatırlatma ve son adımda kişiye özel indirim kodu gönderen, abonelikli bir ikas uygulaması.

**Architecture:** Mevcut ikas Next.js şablonu paneli (iframe) ve OAuth'u sunar. Alan mantığı `src/server/**` altında,
saf fonksiyonlar + dışa bağımlılıkları arayüzle alan servisler olarak yazılır. Aynı repodaki `src/jobs/tick.ts`
Render Cron Job olarak her dakika çalışır: sepetleri yakalar, zamanı gelen mesajları gönderir. Veriler PostgreSQL'de
(Prisma 7). ikas ve Meta çağrıları `IkasGateway` / `MetaClient` arayüzlerinin arkasındadır; testler sahteleriyle çalışır.

**Tech Stack:** Next.js 16.5, React 19, TypeScript strict, Prisma 7 + `@prisma/adapter-pg`, PostgreSQL 17 (yerelde
Docker), Vitest, `@ikas/admin-api-client` + GraphQL codegen, Meta WhatsApp Cloud API (fetch), `tsx`, Render.

**Spec:** `docs/superpowers/specs/2026-12-14-whatsapp-sepet-hatirlatma-design.md` — her görevden önce ilgili bölümünü oku.

## Global Constraints

- `AGENTS.md` kuralları geçerli: ikas GraphQL belgeleri yalnızca `src/lib/ikas-client/graphql-requests.ts` içinde,
  ardından `pnpm codegen`; yeni bir ikas işlemi eklemeden önce şemayı introspect et (ikas MCP yoksa
  `https://api.myikas.com/api/v2/admin/graphql` üzerinde `__type` sorgusu). Ham GraphQL string'i route/komponentte yok.
- Panel API'leri `/api/ikas/recovery/*` altında; `getUserFromRequest` + `AuthTokenManager` ile doğrular; merchantId
  yalnızca JWT'den alınır. Tarayıcıdan ikas veya Meta çağrılmaz.
- UI: `pnpm ui:check` → gerekiyorsa `pnpm ui:sync`; `ikas-ui.md` okunur; `@ikas` bileşenleri; uygulama adı/logo
  iframe'de çizilmez; seviye 1 sekmeler solid, seviye 2 `variant="line"`.
- Sırlar (ikas token, WhatsApp erişim anahtarı, App Secret, ENCRYPTION_KEY) asla loglanmaz ve hiçbir API yanıtına girmez.
  Panelde erişim anahtarı yalnızca son 4 karakteriyle gösterilir.
- Saat dilimi varsayılanı `Europe/Istanbul`. Sessiz saatler varsayılanı 21:00–09:00.
- Varsayılan akış adımları (dakika, `lastActivityDate`'ten itibaren): `60`, `1440`, `2880`; indirim yalnızca son adımda.
- Varsayılan indirim: `RATIO` %10, kod geçerliliği 48 saat, kod formatı `WA-` + 6 karakter `[A-HJ-NP-Z2-9]`.
- Sabitler: yakalama aralığı mağaza başına 5 dk; geriye bakış 7 gün; gecikme eşiği 60 dk; tekrar deneme en fazla 3
  (1, 5, 15 dk sonra); müşteri başına 30 günde 1 indirim kodu; kişisel veri saklama 90 gün; ikas sayfa boyutu 50.
- İzin kuralı: yalnızca `customer.smsSubscriptionStatus === 'SUBSCRIBED'`. `phoneSubscriptionStatus` ve
  `isPhoneVerified` aranmaz.
- Ret anahtar sözcükleri (Türkçe küçük harfe çevrilip kırpıldıktan sonra tam eşleşme): `dur`, `stop`, `iptal`;
  hızlı yanıt payload'u `OPT_OUT`.
- Meta Graph API sürümü `META_GRAPH_API_VERSION` ortam değişkeninden, varsayılan `v23.0` (uygulamaya başlarken Meta
  dokümanından güncel sürümü doğrula ve varsayılanı ona çek).
- Yeni ortam değişkenleri: `DATABASE_URL` (postgres), `DATABASE_URL_TEST`, `ENCRYPTION_KEY` (32 bayt, base64),
  `META_GRAPH_API_VERSION`. Hepsi `.env.example`'a eklenir.
- `src/server/**` ve `src/jobs/**` dosyaları `server-only` import etmez (cron betiği Next dışında çalışır); bunları
  istemci komponentleri import etmez.
- Commit mesajları Conventional Commits (`feat(recovery): …`). Her görev sonunda `pnpm lint` ve `pnpm build` geçer.

## Review Focus

1. **Farklı telefon biçimleri** (`0532 123 45 67`, `+90 532…`, `5321234567`, `90532…`, boşluk/tire) → hepsi
   `+905321234567`'e normalize olur; çözülemeyen numara "atlandı: telefon yok" olur, hata fırlatmaz. (Task 2 testleri)
2. **Gece yarısını aşan sessiz saat** (21:00–09:00) ve sessiz saat bitişinin ertesi güne düşmesi → mesaj aralığın
   bitişine (09:00, mağaza saat dilimi) kayar; aralık dışı zamanlar değişmez. (Task 3 testleri)
3. **Bir mağazada ikas/Meta hatası** (token süresi dolmuş, 500) → o mağaza atlanır, diğer mağazaların yakalama ve
   gönderimi sürer; tick sıfır dışı kodla çıkmaz. (Task 13 testi)
4. **Müşteri sepete geri dönüp `lastActivityDate` değişirse** → gönderilmiş adımlar tekrar gönderilmez; yalnızca
   bekleyen adımlar yeni tarihe göre kayar. (Task 8 testi)
5. **Sipariş webhook'u sepet yakalanmadan önce gelirse** veya aynı webhook iki kez gelirse → hata yok, çift sayım yok;
   sonraki yakalama turunda sepet takibe alınmaz. (Task 10 testleri)

---

## File Structure

```
docker-compose.yml                         Postgres 17 (dev + test DB)
vitest.config.ts, test/setup-db.ts         Vitest + test DB sıfırlama
render.yaml                                Render blueprint (web + cron + postgres)
prisma/schema.prisma                       Postgres + yeni modeller
src/lib/prisma.ts                          PrismaPg adapter
src/server/
  config.ts                                env okuma + sabitler (Global Constraints'teki değerler)
  crypto/secret-box.ts                     AES-256-GCM encrypt/decrypt
  phone.ts                                 normalizePhone, maskPhone
  recovery/settings.ts                     FlowSettings tipi, varsayılanlar, zod şeması, load/save
  recovery/schedule.ts                     shiftOutOfQuietHours, computeStepSendAt
  recovery/eligibility.ts                  evaluateEligibility
  recovery/coupon.ts                       generateCouponCode, ensureDiscountCoupon
  recovery/capture.ts                      captureMerchantCarts
  recovery/send.ts                         sendDueMessages
  recovery/recover.ts                      handleOrderCreated, handleAppDeleted
  recovery/opt-out.ts                      isOptOutMessage, applyOptOut, applyStatusUpdate
  recovery/retention.ts                    anonymizeOldCarts
  recovery/stats.ts                        getOverviewStats, listHistory
  ikas/gateway.ts                          IkasGateway arayüzü + createIkasGateway
  ikas/mappers.ts                          ürün özeti, sepet linki
  merchant/onboarding.ts                   onMerchantAuthorized, refreshLicence, setLicenceFromPayment
  whatsapp/meta-client.ts                  MetaClient arayüzü + createMetaClient
  whatsapp/templates.ts                    APP_TEMPLATES, buildTemplateParams
  whatsapp/connection.ts                   bağlantı kaydet/oku/doğrula, şablon senkronu
  whatsapp/webhook.ts                      verifyMetaSignature, parseMetaWebhook
src/jobs/tick.ts, src/jobs/run-tick.ts     cron giriş noktası + test edilebilir çekirdek
src/app/api/ikas/recovery/**/route.ts      panel API'leri (ince; src/server'ı çağırır)
src/app/api/webhooks/ikas/route.ts         order/created + app/deleted
src/app/api/webhooks/payment/route.ts      (değişir) lisans durumunu günceller
src/app/api/webhooks/whatsapp/[connectionKey]/route.ts
src/app/api/oauth/callback/ikas/route.ts   (değişir) onMerchantAuthorized çağrısı
src/app/dashboard/page.tsx                 (değişir) sekmeli panel kabuğu
src/components/recovery/*.tsx              sekme içerikleri
src/lib/api-requests.ts                    (değişir) recovery uç noktaları
```

Testler kaynak dosyanın yanında: `*.test.ts`. DB'ye dokunan testler `DATABASE_URL_TEST` kullanır.

---

### Task 1: Altyapı — PostgreSQL, Prisma şeması, Vitest

**Files:**
- Create: `docker-compose.yml`, `vitest.config.ts`, `test/setup-db.ts`, `test/empty-module.ts`, `src/server/config.ts`, `src/server/db.test.ts`
- Modify: `prisma/schema.prisma`, `prisma.config.ts`, `src/lib/prisma.ts`, `package.json`, `.env.example`

**Interfaces:**
- Produces: Prisma modelleri ve enum'ları (aşağıda; sonraki tüm görevler bu adları kullanır), `prisma` istemcisi,
  `serverConfig` (`src/server/config.ts`):
  ```ts
  export const serverConfig: {
    encryptionKey: string; metaGraphApiVersion: string; deployUrl: string;
    clientSecret: string; timezoneDefault: 'Europe/Istanbul';
    captureIntervalMinutes: 5; lookbackDays: 7; overdueMinutes: 60; maxRetries: 3;
    retryDelaysMinutes: [1, 5, 15]; discountCooldownDays: 30; retentionDays: 90; ikasPageSize: 50;
  }
  ```

- [ ] **Step 0: Şablonun mevcut halini commit'le** — `git status` ile `.env` ve `prisma/*.db`'nin listede olmadığını doğrula, sonra `git add -A && git commit -m "chore: import ikas app starter template"`.
- [ ] **Step 1: Bağımlılıklar** — `pnpm add @prisma/adapter-pg pg` ; `pnpm add -D vitest tsx @types/pg vite-tsconfig-paths` ; `pnpm remove @prisma/adapter-better-sqlite3` (varsa `better-sqlite3` da). Script'ler: `"test": "vitest run"`, `"test:watch": "vitest"`, `"db:up": "docker compose up -d"`, `"job:tick": "tsx --conditions=react-server src/jobs/tick.ts"`.
- [ ] **Step 2: `docker-compose.yml`** — `postgres:17` servisi, port 5432, kullanıcı/şifre `app/app`, DB `recovery`; init script ile ikinci DB `recovery_test`. `.env.example`'a `DATABASE_URL=postgresql://app:app@localhost:5432/recovery`, `DATABASE_URL_TEST=postgresql://app:app@localhost:5432/recovery_test`, `ENCRYPTION_KEY=` (yorumda üretim komutu: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`), `META_GRAPH_API_VERSION=v23.0`.
- [ ] **Step 3: Prisma şeması** — `provider = "postgresql"`. `AuthToken` korunur. Eklenecek modeller (alan adları sabit; tipler/indeksler senin kararın):
  - `Merchant`: `id` (= ikas merchantId), `authorizedAppId @unique`, `storeName`, `storefrontUrl String?`, `timezone String @default("Europe/Istanbul")`, `licenceActive Boolean @default(false)`, `licenceCheckedAt DateTime?`, `lastCaptureAt DateTime?`, `uninstalledAt DateTime?`, zaman damgaları.
  - `WhatsAppConnection`: `merchantId @unique`, `phoneNumberId String?`, `wabaId String?`, `accessTokenEnc String?`, `accessTokenLast4 String?`, `appSecretEnc String?`, `connectionKey @unique`, `verifyToken`, `displayName String?`, `qualityRating String?`, `status ConnectionStatus @default(NOT_CONNECTED)`, `webhookVerifiedAt DateTime?`, `lastVerifiedAt DateTime?`, `lastError String?`.
  - `WhatsAppTemplate`: `merchantId`, `name`, `language`, `metaStatus TemplateStatus`, `metaTemplateId String?`, `rejectedReason String?`; `@@unique([merchantId, name, language])`.
  - `FlowSettings`: `merchantId @unique`, `enabled Boolean @default(false)`, `settingsJson Json` (Task 3 şeması), `campaignId String?`, `campaignConfigHash String?`.
  - `RecoveryCart`: `merchantId`, `cartId`, `customerId String?`, `phone String?`, `customerFirstName String?`, `totalPrice Decimal`, `currencyCode`, `productSummary String?`, `lastActivityDate DateTime`, `status CartStatus`, `skipReason SkipReason?`, `stepsSent Int @default(0)`, `couponCode String?`, `recoveredOrderId String?`, `recoveredTotal Decimal?`, `recoveredWithCoupon Boolean @default(false)`, `recoveredAt DateTime?`, `anonymizedAt DateTime?`; `@@unique([merchantId, cartId])`.
  - `ScheduledMessage`: `recoveryCartId`, `merchantId`, `stepIndex Int`, `sendAt DateTime`, `status MessageStatus @default(PENDING)`, `attempts Int @default(0)`, `metaMessageId String? @unique`, `templateName String?`, `error String?`, `couponCode String?`, `sentAt DateTime?`, `updatedAt @updatedAt`; `@@unique([recoveryCartId, stepIndex])`, indeks `[status, sendAt]`.
  - `UsageCounter`: `merchantId`, `month String` (`YYYY-MM`), `messagesSent Int`; `@@unique([merchantId, month])`.
  - `OptOut`: `merchantId`, `phone`, `customerId String?`, `source OptOutSource`, `syncedToIkas Boolean @default(false)`, `createdAt`; `@@unique([merchantId, phone])`.
  - `DiscountGrant`: `merchantId`, `customerId`, `couponCode`, `createdAt`; indeks `[merchantId, customerId, createdAt]`.
  - `JobState`: `key String @id`, `value String`, `updatedAt` (günlük işlerin son çalışma zamanı için).
  - Enum'lar: `ConnectionStatus { NOT_CONNECTED VERIFIED ERROR }`, `TemplateStatus { NOT_SUBMITTED PENDING APPROVED REJECTED }`, `CartStatus { TRACKING SKIPPED RECOVERED EXPIRED SUPERSEDED }`, `SkipReason { GUEST NO_PHONE NO_CONSENT BELOW_MIN OPTED_OUT }`, `MessageStatus { PENDING SENDING SENT DELIVERED READ FAILED CANCELLED SKIPPED_OVERDUE }`, `OptOutSource { BUTTON TEXT }`.
- [ ] **Step 4: `src/lib/prisma.ts`** — `new PrismaPg({ connectionString: process.env.DATABASE_URL })`; global singleton deseni korunur. `prisma.config.ts`'te SQLite varsayılan URL'ini kaldır.
- [ ] **Step 5: Vitest** — `vitest.config.ts`: `vite-tsconfig-paths`, `environment: 'node'`, `fileParallelism: false`, `globalSetup: 'test/setup-db.ts'`, `resolve.alias: { 'server-only': 'test/empty-module.ts' }`, test ortamında `process.env.DATABASE_URL = process.env.DATABASE_URL_TEST`. `setup-db.ts` test DB'ye `prisma db push --force-reset` çalıştırır. Her DB test dosyası `beforeEach`'te tabloları temizler (ortak `test/reset-db.ts` yardımcısı).
- [ ] **Step 6: Failing test** `src/server/db.test.ts`:
  ```ts
  it('creates and reads a merchant in the test database', async () => {
    await prisma.merchant.create({ data: { id: 'm1', authorizedAppId: 'a1', storeName: 'demo' } });
    expect((await prisma.merchant.findUnique({ where: { id: 'm1' } }))?.timezone).toBe('Europe/Istanbul');
  });
  ```
- [ ] **Step 7:** `pnpm db:up && pnpm prisma:generate && pnpm test` → PASS. Yerel `.env`'de `DATABASE_URL`'i postgres'e çevir (kullanıcıya bildir); `pnpm build` → PASS.
- [ ] **Step 8: Commit** — `build(db): switch to postgres and add recovery schema with vitest`

---

### Task 2: Şifreleme ve telefon yardımcıları

**Files:** Create `src/server/crypto/secret-box.ts`, `src/server/phone.ts` ve yanlarında `*.test.ts`.

**Interfaces:**
- Produces:
  ```ts
  export function encryptSecret(plain: string, keyB64?: string): string   // "v1:<iv>:<tag>:<cipher>" (base64 parçalar)
  export function decryptSecret(payload: string, keyB64?: string): string
  export function normalizePhone(raw: string | null | undefined): string | null  // E.164, yalnızca TR cep (+905xxxxxxxxx)
  export function maskPhone(e164: string): string
  ```

- [ ] **Step 1: Failing tests**
  ```ts
  it('round-trips a secret and produces different ciphertext each time', ...)   // decrypt(encrypt(x)) === x; iki encrypt farklı
  it('fails to decrypt with a different key', ...)                              // toThrow
  it.each([
    ['0532 123 45 67', '+905321234567'], ['+90 532 123 45 67', '+905321234567'],
    ['5321234567', '+905321234567'], ['905321234567', '+905321234567'], ['(0532) 123-45-67', '+905321234567'],
  ])('normalizes %s', (raw, e164) => expect(normalizePhone(raw)).toBe(e164));
  it.each(['', null, '12345', '+4915112345678', '0212 123 45 67'])('rejects %s', r => expect(normalizePhone(r)).toBeNull());
  it('masks a phone', () => expect(maskPhone('+905321234567')).toBe('+90 5** *** 45 67'));
  ```
  (Sabit hat `0212…` reddedilir: TR cep numaraları `5` ile başlar.)
- [ ] **Step 2:** `pnpm test src/server/crypto src/server/phone` → FAIL.
- [ ] **Step 3:** Uygula. `node:crypto` `aes-256-gcm`, 12 bayt rastgele IV; anahtar varsayılan `serverConfig.encryptionKey`, çözülen anahtar 32 bayt değilse açık hata (anahtarı mesaja yazmadan).
- [ ] **Step 4:** PASS.
- [ ] **Step 5: Commit** — `feat(core): add secret encryption and phone normalization`

---

### Task 3: Akış ayarları ve zamanlama

**Files:** Create `src/server/recovery/settings.ts`, `src/server/recovery/schedule.ts`, `src/server/whatsapp/templates.ts` (bu görevde yalnızca `AppTemplateName` tipi) + testleri.

**Interfaces:**
- Produces:
  ```ts
  export type AppTemplateName = 'sepet_hatirlatma_1' | 'sepet_hatirlatma_2' | 'sepet_indirim';   // templates.ts
  export type FlowStep = { delayMinutes: number; templateName: AppTemplateName; withDiscount: boolean };
  export type DiscountSettings = { type: 'RATIO' | 'FIXED_AMOUNT'; value: number; validityHours: number; minCartTotal: number | null };
  export type FlowSettingsData = {
    steps: FlowStep[];                    // 1–3 adım, delay kesin artan, withDiscount yalnızca son adımda
    discountEnabled: boolean; discount: DiscountSettings;
    quietHours: { start: string; end: string } | null;   // "HH:mm"
    minCartTotal: number | null;
  };
  export const DEFAULT_FLOW_SETTINGS: FlowSettingsData;   // 60/sepet_hatirlatma_1, 1440/sepet_hatirlatma_2, 2880/sepet_indirim(withDiscount); discountEnabled true; RATIO 10; 48 sa; 21:00–09:00; min null
  export const flowSettingsSchema: z.ZodType<FlowSettingsData>;
  export async function loadFlowSettings(merchantId: string): Promise<{ enabled: boolean; data: FlowSettingsData; campaignId: string | null; campaignConfigHash: string | null }>;
  export async function saveFlowSettings(merchantId: string, input: { enabled: boolean; data: FlowSettingsData }): Promise<void>;
  export function shiftOutOfQuietHours(at: Date, quiet: { start: string; end: string } | null, timeZone: string): Date;
  export function computeStepSendAt(lastActivity: Date, step: FlowStep, quiet: FlowSettingsData['quietHours'], timeZone: string): Date;
  ```
  `saveFlowSettings`: kayıtlı ayara göre adım gecikmeleri veya sessiz saat değiştiyse o mağazanın `PENDING` mesajlarının `sendAt`'ini yeniden hesaplar; `enabled` true→false ise o mağazanın `PENDING` mesajlarını `CANCELLED` yapar (spec 6.3 "Ayar değişiklikleri").

- [ ] **Step 1: Failing tests** (`schedule.test.ts`, `TZ = 'Europe/Istanbul'`, UTC+3):
  ```ts
  const q = { start: '21:00', end: '09:00' };
  it('leaves a time outside quiet hours unchanged', () => expect(shiftOutOfQuietHours(new Date('2026-12-14T12:00:00+03:00'), q, TZ).toISOString()).toBe('2026-12-14T09:00:00.000Z'));
  it('moves an evening time to next morning', () => expect(shiftOutOfQuietHours(new Date('2026-12-14T22:30:00+03:00'), q, TZ).toISOString()).toBe('2026-12-15T06:00:00.000Z'));
  it('moves an after-midnight time to the same morning', () => expect(shiftOutOfQuietHours(new Date('2026-12-15T02:00:00+03:00'), q, TZ).toISOString()).toBe('2026-12-15T06:00:00.000Z'));
  it('treats start as inclusive and end as exclusive', ...)   // 21:00 → ertesi 09:00; 09:00 değişmez
  it('supports a same-day window like 13:00-14:00', ...)       // 13:30 → 14:00
  it('returns the input when quiet hours are null', ...)
  it('adds the step delay then shifts', () => expect(computeStepSendAt(new Date('2026-12-14T20:30:00+03:00'), { delayMinutes: 60, templateName: 'sepet_hatirlatma_1', withDiscount: false }, q, TZ).toISOString()).toBe('2026-12-15T06:00:00.000Z'));
  ```
  `settings.test.ts`: varsayılanlar şemadan geçer; 4 adım, eşit/azalan gecikme, ilk adımda `withDiscount`, `value <= 0`, `RATIO` için `value > 100`, `"25:00"` reddedilir; kaydı olmayan mağazada `loadFlowSettings` varsayılanı ve `enabled: false` döner; `saveFlowSettings` gecikme değişince `PENDING` mesajı kaydırır, `SENT` mesaja dokunmaz; kapatınca `PENDING` → `CANCELLED` (DB testleri).
- [ ] **Step 2:** FAIL. **Step 3:** Uygula (saat dilimi hesabı `Intl.DateTimeFormat` ile; ek kütüphane yok; yeniden hesap için sepetin `lastActivityDate`'i ve mesajın `stepIndex`'i kullanılır). **Step 4:** PASS.
- [ ] **Step 5: Commit** — `feat(recovery): add flow settings and quiet-hours scheduling`

---

### Task 4: Uygunluk kuralları

**Files:** Create `src/server/recovery/eligibility.ts` + test.

**Interfaces:**
- Consumes: `normalizePhone` (Task 2), `FlowSettingsData` (Task 3).
- Produces:
  ```ts
  export type CustomerSnapshot = { id: string; firstName: string | null; phone: string | null; smsSubscriptionStatus: string | null };
  export type EligibilityInput = { customerId: string | null; customer: CustomerSnapshot | null; cartTotal: number; settings: FlowSettingsData; isOptedOut: (phoneE164: string) => boolean };
  export type EligibilityResult = { ok: true; phone: string } | { ok: false; reason: 'GUEST' | 'NO_PHONE' | 'NO_CONSENT' | 'BELOW_MIN' | 'OPTED_OUT' };
  export function evaluateEligibility(input: EligibilityInput): EligibilityResult;
  export function canReceiveDiscount(lastGrantAt: Date | null, now: Date, cooldownDays: number): boolean;
  ```
- [ ] **Step 1: Failing tests** — kontrol sırası testle sabitlenir: `customerId` yok → `GUEST`; müşteri yok / telefon yok / normalize edilemiyor → `NO_PHONE`; `smsSubscriptionStatus` `'SUBSCRIBED'` değil (`'PENDING_CONFIRMATION'`, `'NOT_SUBSCRIBED'`, `null`) → `NO_CONSENT`; `isOptedOut` true → `OPTED_OUT`; `minCartTotal: 500` ve tutar `499.99` → `BELOW_MIN`; hepsi tamamsa `{ ok: true, phone: '+905321234567' }`. `canReceiveDiscount`: `null` → true; 29 gün önce → false; tam 30 gün önce → true.
- [ ] **Step 2:** FAIL. **Step 3:** Uygula. **Step 4:** PASS.
- [ ] **Step 5: Commit** — `feat(recovery): add eligibility rules`

---

### Task 5: ikas ağ geçidi

**Files:**
- Modify: `src/lib/ikas-client/graphql-requests.ts`, `src/lib/ikas-client/generated/graphql.ts` (codegen)
- Create: `src/server/ikas/gateway.ts`, `src/server/ikas/mappers.ts`, `src/server/ikas/mappers.test.ts`

**Interfaces:**
- Consumes: `getIkas(token)` (`src/helpers/api-helpers.ts`), `AuthTokenManager.get(authorizedAppId)`, `CustomerSnapshot` (Task 4).
- Produces:
  ```ts
  export type AbandonedCart = { id: string; customerId: string | null; totalPrice: number; currencyCode: string; lastActivityDate: Date; itemNames: string[]; itemCount: number };
  export class IkasGatewayError extends Error {}
  export interface IkasGateway {
    listAbandonedCarts(args: { since: Date; page: number; limit: number }): Promise<{ carts: AbandonedCart[]; hasNext: boolean }>;  // recoveryStatus NOT_RECOVERED, lastActivityDate >= since
    listRecoveredCartIds(cartIds: string[]): Promise<string[]>;      // verilen id'lerden ikas'ta RECOVERED olanlar
    getCustomer(id: string): Promise<CustomerSnapshot | null>;
    setSmsUnsubscribed(customerId: string): Promise<void>;            // updateCustomer smsSubscriptionStatus NOT_SUBSCRIBED
    createDiscountCampaign(args: { title: string; type: 'RATIO' | 'FIXED_AMOUNT'; value: number; minCartTotal: number | null }): Promise<string>; // campaignId
    addCustomerCoupon(args: { campaignId: string; code: string; customerId: string; validUntil: Date }): Promise<void>;
    getStorefrontUrl(): Promise<string | null>;                       // varsayılan vitrin alan adı, "https://alan-adi"
    saveWebhooks(endpoint: string, scopes: string[]): Promise<void>;
    getLicenceActive(authorizedAppId: string): Promise<boolean>;      // appSubscriptions'da bu authorizedAppId'li, deleted olmayan kayıt var mı
  }
  export async function createIkasGateway(authorizedAppId: string): Promise<IkasGateway>;  // token yoksa IkasGatewayError
  export function buildProductSummary(itemNames: string[], itemCount: number): string;      // mappers.ts
  export function cartUrl(storefrontUrl: string | null, storeName: string): string;          // mappers.ts
  ```
- [ ] **Step 1: Şema keşfi** — Her işlemi introspect et ve seçtiğin alanları commit mesajının gövdesine yaz: `listAbandonedCheckouts` (+ `Cart.items`'tan ürün adı alanı), `listCustomer` (id filtresiyle), `updateCustomer`, `createCampaign`, `addCouponsToCampaign` (kupon girdisi: `code`, `applicableCustomerId`, `usageLimit: 1`, bitiş tarihi), `listStorefront` (varsayılan alan adı), `saveWebhooks`, `getMerchantLicence` (mevcut). Kampanya değerleri: `hasCoupon: true`, `usageLimitPerCustomer: 1`, `canCombineWithOtherCampaigns: false`, `onlyUseCustomer: true` (alan bu anlama geliyorsa), başlık `WhatsApp Sepet Hatırlatma`.
- [ ] **Step 2:** Belgeleri `graphql-requests.ts`'e ekle → `pnpm codegen` → `pnpm build` PASS.
- [ ] **Step 3: Failing tests** (`mappers.test.ts`):
  ```ts
  expect(buildProductSummary(['Mavi Gömlek'], 1)).toBe('Mavi Gömlek');
  expect(buildProductSummary(['Mavi Gömlek', 'Kot'], 3)).toBe('Mavi Gömlek ve 2 ürün daha');
  expect(buildProductSummary([], 0)).toBe('ürünlerin');
  expect(buildProductSummary(['A'.repeat(80)], 1).length).toBeLessThanOrEqual(60);  // "…" ile kesilir
  expect(cartUrl('https://demo.com', 'demo')).toBe('https://demo.com/cart');
  expect(cartUrl('https://demo.com/', 'demo')).toBe('https://demo.com/cart');
  expect(cartUrl(null, 'demo')).toBe('https://demo.myikas.com/cart');
  ```
- [ ] **Step 4:** Uygula; `isSuccess` false olan her yanıtta `IkasGatewayError` (mesajda token yok). **Step 5:** PASS; `pnpm build` PASS.
- [ ] **Step 6: Commit** — `feat(ikas): add gateway for carts, customers, coupons and webhooks`

---

### Task 6: Meta istemcisi, şablonlar ve webhook doğrulama

**Files:** Create `src/server/whatsapp/meta-client.ts`, `src/server/whatsapp/webhook.ts`; Modify `src/server/whatsapp/templates.ts`; testleri.

**Interfaces:**
- Consumes: `AppTemplateName` (Task 3).
- Produces:
  ```ts
  // meta-client.ts
  export class MetaApiError extends Error { code: number | null; httpStatus: number | null; isAuthError: boolean; isTransient: boolean }
  // isAuthError: code 190 veya HTTP 401/403; isTransient: ağ hatası, HTTP >= 500, 429, code 4 / 80007 / 130429
  export interface MetaClient {
    getPhoneNumber(): Promise<{ displayPhoneNumber: string; verifiedName: string; qualityRating: string | null }>;
    sendTemplate(args: { to: string; name: string; language: string; bodyParams: string[]; optOutPayload: string | null }): Promise<{ messageId: string }>;
    sendText(args: { to: string; body: string }): Promise<{ messageId: string }>;
    createTemplate(def: AppTemplateDefinition): Promise<{ id: string; status: string }>;
    listTemplates(names: string[]): Promise<Array<{ id: string; name: string; language: string; status: string; rejectedReason: string | null }>>;
  }
  export function createMetaClient(args: { phoneNumberId: string; wabaId: string; accessToken: string; version?: string; fetchImpl?: typeof fetch }): MetaClient;

  // templates.ts
  export type AppTemplateDefinition = { name: AppTemplateName; language: 'tr'; category: 'MARKETING'; body: string; example: string[]; quickReply: 'Bir daha gönderme' };
  export const APP_TEMPLATES: Record<AppTemplateName, AppTemplateDefinition>;
  export type TemplateContext = { firstName: string | null; storeName: string; productSummary: string; cartUrl: string; discountLabel?: string; couponCode?: string; validUntil?: Date };
  export function buildTemplateParams(name: AppTemplateName, ctx: TemplateContext, timeZone: string): string[];
  export function formatDiscountLabel(type: 'RATIO' | 'FIXED_AMOUNT', value: number, currencyCode: string): string;  // "%10" / "50 TL"

  // webhook.ts
  export function verifyMetaSignature(rawBody: string, signatureHeader: string | null, appSecret: string): boolean;
  export type MetaInboundEvent =
    | { kind: 'message'; from: string; text: string | null; buttonPayload: string | null }
    | { kind: 'status'; messageId: string; status: 'sent' | 'delivered' | 'read' | 'failed'; errorTitle: string | null };
  export function parseMetaWebhook(body: unknown): MetaInboundEvent[];
  ```
- Şablon metinleri (aynen; `{{n}}` sırası `buildTemplateParams` çıktısıyla eşleşir):
  - `sepet_hatirlatma_1`: `Merhaba {{1}}, {{2}} mağazasındaki sepetinde ürünlerin seni bekliyor: {{3}}. Sepetine dönmek için: {{4}}` → params `[ad, mağaza, ürün özeti, link]`
  - `sepet_hatirlatma_2`: `Merhaba {{1}}, {{3}} hâlâ {{2}} sepetinde. Siparişini tamamlamak için: {{4}}` → aynı params
  - `sepet_indirim`: `Merhaba {{1}}, {{2}} sepetindeki ürünler için sana özel {{3}} indirim kodun: {{4}}. Kod {{5}} tarihine kadar geçerli. Sepetine dön: {{6}}` → `[ad, mağaza, indirim etiketi, kod, bitiş, link]`
  - Ad yoksa `değerli müşterimiz`. Bitiş `15.12.2026 21:00` biçiminde, mağaza saat diliminde.
  - Her şablonda tek hızlı yanıt butonu `Bir daha gönderme`; gönderimde payload `OPT_OUT`.
- [ ] **Step 1: Failing tests** — sahte `fetchImpl` ile:
  - `sendTemplate` `https://graph.facebook.com/v23.0/{phoneNumberId}/messages`'a `Authorization: Bearer <token>` ile POST eder; gövdede `messaging_product: 'whatsapp'`, `template.name`, `template.language.code === 'tr'`, body parametreleri ve `{ type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: 'OPT_OUT' }] }`; dönen `messages[0].id`'yi verir. `optOutPayload: null` → buton bileşeni yok.
  - Meta `{"error":{"code":190}}` + 401 → `isAuthError: true, isTransient: false`; 503 → `isTransient: true`; `code: 131026` → ikisi de false; `fetch` reddedilirse `isTransient: true`.
  - Hiçbir hata mesajı erişim anahtarını içermez.
  - `createTemplate` gövdesi: `name`, `language: 'tr'`, `category: 'MARKETING'`, `components` içinde `BODY` (`example.body_text: [example]`) ve `BUTTONS` (`QUICK_REPLY`, `Bir daha gönderme`).
  - `buildTemplateParams('sepet_indirim', …)` 6 eleman, beklenen sırada; `firstName: null` → `'değerli müşterimiz'`; `formatDiscountLabel('RATIO', 10, 'TRY') === '%10'`, `('FIXED_AMOUNT', 50, 'TRY') === '50 TL'`.
  - `verifyMetaSignature`: doğru `sha256=<hex>` → true; yanlış/eksik başlık → false.
  - `parseMetaWebhook`: `button` tipli mesajdan `buttonPayload: 'OPT_OUT'`; `interactive.button_reply.id` de payload sayılır; `text.body` → `text`; `statuses[]` → status olayları; beklenmeyen yapı → `[]` (fırlatmaz).
- [ ] **Step 2:** FAIL. **Step 3:** Uygula (yalnızca `fetch`; imza karşılaştırması `crypto.timingSafeEqual`). **Step 4:** PASS.
- [ ] **Step 5: Commit** — `feat(whatsapp): add meta cloud api client, templates and webhook parsing`

---

### Task 7: Mağaza kaydı, WhatsApp bağlantısı ve kurulum uç noktaları

**Files:**
- Create: `src/server/merchant/onboarding.ts`, `src/server/whatsapp/connection.ts` + testleri; `src/app/api/ikas/recovery/whatsapp/route.ts` (GET/PUT), `.../whatsapp/verify/route.ts` (POST), `.../whatsapp/test/route.ts` (POST), `.../templates/route.ts` (GET/POST), `.../settings/route.ts` (GET/PUT)
- Modify: `src/app/api/oauth/callback/ikas/route.ts`, `src/app/api/webhooks/payment/route.ts`, `src/lib/api-requests.ts`

**Interfaces:**
- Consumes: Task 2, 3, 5, 6.
- Produces:
  ```ts
  // onboarding.ts
  export async function onMerchantAuthorized(args: { merchantId: string; authorizedAppId: string; storeName: string }, gw: IkasGateway): Promise<void>;
  // Merchant upsert; storefrontUrl = gw.getStorefrontUrl(); gw.saveWebhooks(`${deployUrl}/api/webhooks/ikas`, ['store/order/created','store/app/deleted']); refreshLicence; uninstalledAt = null.
  export async function refreshLicence(merchantId: string, gw: IkasGateway): Promise<boolean>;   // licenceActive + licenceCheckedAt
  export async function setLicenceFromPayment(merchantId: string, paymentStatus: string): Promise<void>;  // PAID→true, PAYMENT_FAILED→false, diğerleri değişmez

  // connection.ts
  export type ConnectionView = { status: 'NOT_CONNECTED' | 'VERIFIED' | 'ERROR'; phoneNumberId: string | null; wabaId: string | null; accessTokenLast4: string | null; displayName: string | null; qualityRating: string | null; webhookUrl: string; verifyToken: string; webhookVerified: boolean; hasAppSecret: boolean; lastError: string | null };
  export async function getConnectionView(merchantId: string): Promise<ConnectionView>;   // kayıt yoksa connectionKey (32 bayt rastgele, base64url) + verifyToken üretip kaydeder; webhookUrl = `${deployUrl}/api/webhooks/whatsapp/${connectionKey}`
  export async function saveConnection(merchantId: string, input: { phoneNumberId: string; wabaId: string; accessToken?: string; appSecret?: string }): Promise<ConnectionView>;  // boş/eksik sır alanları korunur; phoneNumberId/wabaId/token değişirse status NOT_CONNECTED
  export async function verifyConnection(merchantId: string, client?: MetaClient): Promise<ConnectionView>;  // getPhoneNumber başarılı → VERIFIED + displayName/quality; hata → ERROR + lastError
  export async function getMetaClientForMerchant(merchantId: string): Promise<MetaClient | null>;           // VERIFIED değilse null
  export async function getAppSecretForConnectionKey(connectionKey: string): Promise<{ merchantId: string; appSecret: string | null; verifyToken: string } | null>;
  export async function markConnectionError(merchantId: string, reason: string): Promise<void>;          // ERROR + FlowSettings.enabled = false (PENDING'ler saveFlowSettings kuralıyla CANCELLED)
  export type TemplateView = { name: AppTemplateName; status: 'NOT_SUBMITTED' | 'PENDING' | 'APPROVED' | 'REJECTED'; rejectedReason: string | null };
  export async function syncTemplates(merchantId: string, client: MetaClient, submitMissing: boolean): Promise<TemplateView[]>;
  export function canEnableFlow(view: ConnectionView, templates: TemplateView[], settings: FlowSettingsData): { ok: true } | { ok: false; reason: 'NOT_VERIFIED' | 'WEBHOOK_NOT_VERIFIED' | 'TEMPLATE_NOT_APPROVED' };
  // kontrol edilen şablonlar: adımlardaki şablonlar + discountEnabled ise sepet_hatirlatma_2 (indirim yedeği)
  ```
  Panel uç noktaları `{ data: … }` döner; hata `{ error: { statusCode, message } }`. `PUT /settings` `flowSettingsSchema` ile doğrular (geçersiz → 400); `enabled: true` ve `canEnableFlow` başarısız → 409 + `reason`. `POST /whatsapp/test` gövde `{ phone }`; `normalizePhone` başarısız → 400; `sepet_hatirlatma_1` onaylıysa örnek değerlerle (`optOutPayload: 'OPT_OUT'`), değilse `hello_world` (`en_US`, `optOutPayload: null`).
  `ApiRequests.recovery`: `getSettings`, `saveSettings`, `getWhatsApp`, `saveWhatsApp`, `verifyWhatsApp`, `sendTestMessage`, `getTemplates`, `submitTemplates`.
- [ ] **Step 1: Failing tests** (DB + sahte gateway/MetaClient):
  - `onMerchantAuthorized` ikinci çağrıda kopya oluşturmaz, `storeName`'i günceller, `saveWebhooks`'u beklenen endpoint ve iki scope ile çağırır.
  - `setLicenceFromPayment('m1','PAID')` → true; `'PAYMENT_FAILED'` → false; `'WAITING_FOR_PAYMENT'` değiştirmez.
  - `saveConnection` erişim anahtarını şifreli saklar (DB değeri düz metni içermez); `getConnectionView` sonucunun JSON'unda anahtar ve app secret geçmez, `accessTokenLast4` var.
  - `saveConnection` `accessToken` olmadan çağrılırsa eski şifreli anahtar korunur.
  - `verifyConnection`: MetaClient hata → `ERROR` + `lastError`; başarı → `VERIFIED`.
  - `canEnableFlow`: doğrulanmamış → `NOT_VERIFIED`; webhook doğrulanmamış → `WEBHOOK_NOT_VERIFIED`; kullanılan şablon `PENDING` → `TEMPLATE_NOT_APPROVED`; hepsi tamam → ok.
  - `markConnectionError` akışı kapatır ve bekleyen mesajları iptal eder.
  - `syncTemplates(…, true)` eksik şablonları `createTemplate` ile gönderir, olanları tekrar göndermez, durumları kaydeder.
- [ ] **Step 2:** FAIL. **Step 3:** Uygula. OAuth callback'te `AuthTokenManager.put`'tan sonra `onMerchantAuthorized(…, await createIkasGateway(authorizedAppId))` çağrılır; hata yakalanıp loglanır, callback yönlendirmesi bozulmaz. Payment webhook `setLicenceFromPayment` çağırır. Route'lar ince kalır. **Step 4:** PASS; `pnpm build` PASS.
- [ ] **Step 5: Commit** — `feat(onboarding): register merchants, whatsapp connection and setup endpoints`

---

### Task 8: Sepet yakalama

**Files:** Create `src/server/recovery/capture.ts` + `capture.test.ts`.

**Interfaces:**
- Consumes: Task 3 (`computeStepSendAt`, `loadFlowSettings`), Task 4, Task 5 (`IkasGateway`, `buildProductSummary`).
- Produces:
  ```ts
  export type CaptureResult = { scanned: number; tracked: number; skipped: number; rescheduled: number; cancelledRecovered: number };
  export async function captureMerchantCarts(merchantId: string, gw: IkasGateway, now: Date): Promise<CaptureResult>;
  export function isCaptureDue(lastCaptureAt: Date | null, now: Date, intervalMinutes: number): boolean;
  ```
- Kurallar (spec 6.3 A):
  1. `since = now - 7 gün`; `hasNext` bitene kadar sayfa sayfa `listAbandonedCarts` (limit 50).
  2. Yeni sepet → `RecoveryCart` oluştur. Müşteriyi tur içi önbellekle çek; `evaluateEligibility` başarısız → `SKIPPED` + `skipReason`, mesaj yok. Başarılı → `phone`, `customerFirstName`, `productSummary`, `TRACKING`.
  3. Daha önce kaydı olan ve `TRACKING` olmayan sepetlere dokunulmaz (`RECOVERED`, `SKIPPED`, `SUPERSEDED` kalıcıdır).
  4. Aynı müşterinin başka `TRACKING` sepeti varsa: onun `PENDING` mesajları `CANCELLED`, o sepet `SUPERSEDED`; yeni sepetin `stepsSent`'i eski sepetinkiyle başlar ve yalnızca `stepIndex >= stepsSent` adımlar planlanır.
  5. Uygun sepet: her planlanacak adım için `ScheduledMessage(PENDING, sendAt = computeStepSendAt(lastActivityDate, step, quietHours, merchant.timezone))`.
  6. Var olan `TRACKING` sepetin `lastActivityDate`'i değiştiyse: kaydı güncelle, yalnızca `PENDING` mesajların `sendAt`'i yeniden hesaplanır.
  7. Bu turda listede olmayan `TRACKING` sepetler için `listRecoveredCartIds` → `RECOVERED` dönenlerin `PENDING` mesajları `CANCELLED`, sepet `RECOVERED`, `recoveredAt = now`.
  8. `PENDING`/`SENDING` mesajı kalmamış ve `lastActivityDate < now - 7 gün` olan `TRACKING` sepetler `EXPIRED` olur.
  9. `Merchant.lastCaptureAt = now`. Sepet başına DB yazımları tek transaction.
- [ ] **Step 1: Failing tests** (DB + sahte gateway, varsayılan ayarlar, akış açık):
  - `tracks an eligible cart and schedules three messages at 60/1440/2880 minutes shifted out of quiet hours`
  - `skips a guest cart` / `skips a customer without SMS consent` / `skips an opted-out phone` (doğru `skipReason`, mesaj yok)
  - `is idempotent across two runs`
  - `reschedules only pending messages when lastActivityDate changes` (adım 0 `SENT`; lastActivity +2 saat → adım 0 aynı, 1 ve 2 kayar)
  - `supersedes the older cart of the same customer and continues from the next step`
  - `cancels pending messages when ikas reports the cart recovered`
  - `does not track a cart already stored as RECOVERED`
  - `expires a tracking cart with no pending messages after 7 days`
  - `isCaptureDue`: `null` → true; 4 dk önce → false; 5 dk önce → true.
- [ ] **Step 2:** FAIL. **Step 3:** Uygula. **Step 4:** PASS.
- [ ] **Step 5: Commit** — `feat(recovery): capture abandoned carts and schedule reminders`

---

### Task 9: Mesaj gönderimi ve indirim kodu

**Files:** Create `src/server/recovery/send.ts`, `src/server/recovery/coupon.ts` + testleri.

**Interfaces:**
- Consumes: Task 3, 4, 5, 6 (`buildTemplateParams`, `formatDiscountLabel`, `MetaApiError`), 7 (`markConnectionError`).
- Produces:
  ```ts
  export function generateCouponCode(random?: () => number): string;            // /^WA-[A-HJ-NP-Z2-9]{6}$/
  export async function ensureDiscountCoupon(args: { merchantId: string; customerId: string; settings: FlowSettingsData; gw: IkasGateway; now: Date }): Promise<{ code: string; validUntil: Date } | null>;
  // Son DiscountGrant 30 günden yeniyse null. FlowSettings.campaignId yoksa veya campaignConfigHash (type|value|minCartTotal) değiştiyse gw.createDiscountCampaign ile yeni kampanya, id + hash kaydedilir. Kod gw.addCustomerCoupon ile eklenir (validUntil = now + validityHours), DiscountGrant yazılır.
  export type SendDeps = { gatewayFor(merchantId: string): Promise<IkasGateway>; metaFor(merchantId: string): Promise<MetaClient | null> };
  export type SendResult = { claimed: number; sent: number; failed: number; cancelled: number; skippedOverdue: number; retried: number };
  export async function sendDueMessages(deps: SendDeps, now: Date, batchSize?: number): Promise<SendResult>;   // varsayılan batch 100
  ```
- Kurallar (spec 6.3 B):
  1. Önce 10 dakikadan uzun süredir `SENDING`'de olanlar (`updatedAt` ile) `PENDING`'e döner. Sonra talep: `UPDATE "ScheduledMessage" SET status='SENDING', "updatedAt"=now() WHERE id IN (SELECT id FROM "ScheduledMessage" WHERE status='PENDING' AND "sendAt" <= $now ORDER BY "sendAt" LIMIT $n FOR UPDATE SKIP LOCKED) RETURNING id` (`$queryRaw`).
  2. `sendAt` `now - 60 dk`'dan eskiyse → `SKIPPED_OVERDUE`.
  3. Son kontrol: sepet `TRACKING` değil, akış kapalı, lisans pasif veya mağaza kaldırılmış, telefon `OptOut`'ta → `CANCELLED`. `gw.getCustomer` izin artık `SUBSCRIBED` değil → `CANCELLED` + sepet `SKIPPED/NO_CONSENT`.
  4. Adım `withDiscount` ve `discountEnabled`: `ensureDiscountCoupon`; `null` dönerse bu adım `sepet_hatirlatma_2` şablonuyla indirimsiz gönderilir.
  5. `metaFor` null → `CANCELLED`, `error = 'whatsapp_not_connected'`. Başarılı `sendTemplate` → `SENT`, `metaMessageId`, `sentAt`, `templateName`, `couponCode`; sepette `stepsSent = stepIndex + 1`, `couponCode`; `UsageCounter[merchant, YYYY-MM (mağaza saat dilimi)] += 1`.
  6. Hata: `isTransient` ve `attempts < 3` → `PENDING`, `sendAt = now + [1,5,15][attempts] dk`, `attempts++`; `isAuthError` → `FAILED` + `markConnectionError`; diğer → `FAILED`, `error = "meta:<code>"` (sır içermez). Bir mesajın hatası diğerlerini durdurmaz.
- [ ] **Step 1: Failing tests** (DB + sahteler):
  - `generateCouponCode` desene uyar; 1000 üretimde `I`, `O`, `0`, `1` yok.
  - `sends a due message, records the meta id and increments usage`
  - `does not send the same message twice when two runs overlap` (`Promise.all([sendDueMessages(...), sendDueMessages(...)])` → `sendTemplate` 1 kez)
  - `skips a message more than 60 minutes overdue`
  - `cancels when the cart was recovered meanwhile` / `cancels when the phone opted out` / `cancels when SMS consent was withdrawn`
  - `creates one campaign and a customer coupon on the discount step and reuses the campaign for the next customer`
  - `creates a new campaign when the discount value changes`
  - `falls back to sepet_hatirlatma_2 without a code when the customer got a code within 30 days`
  - `retries a transient error after 1 minute and fails after 3 attempts`
  - `marks the connection ERROR and disables the flow on an auth error`
  - `requeues messages stuck in SENDING for more than 10 minutes`
- [ ] **Step 2:** FAIL. **Step 3:** Uygula. **Step 4:** PASS.
- [ ] **Step 5: Commit** — `feat(recovery): send due reminders with per-customer discount codes`

---

### Task 10: ikas webhook'ları — kurtarma ve kaldırma

**Files:** Create `src/server/recovery/recover.ts` + test; `src/app/api/webhooks/ikas/route.ts` + route testi.

**Interfaces:**
- Produces:
  ```ts
  export type OrderCreatedPayload = { id: string; cartId: string | null; customerId: string | null; couponCode: string | null; totalFinalPrice: number };
  export async function handleOrderCreated(merchantId: string, order: OrderCreatedPayload, now: Date): Promise<'recovered' | 'no-match' | 'already-recovered'>;
  export async function handleAppDeleted(merchantId: string, now: Date): Promise<void>;
  ```
- Kurallar (spec 6.5, 6.6):
  - Eşleşme önce `cartId` ile; yoksa aynı mağaza + `customerId` + `TRACKING` + `lastActivityDate >= now - 7 gün` (en yenisi). Eşleşince `PENDING` mesajlar `CANCELLED`, sepet `RECOVERED`, `recoveredOrderId`, `recoveredTotal`, `recoveredAt`, `recoveredWithCoupon = cart.couponCode != null && order.couponCode === cart.couponCode`.
  - Zaten `RECOVERED` → `'already-recovered'`, değişiklik yok.
  - Eşleşme yoksa ve `cartId` doluysa `RecoveryCart(cartId, status RECOVERED, stepsSent 0, recoveredOrderId, …)` oluşturulur ki sonraki yakalama takibe almasın → `'no-match'`.
  - `handleAppDeleted`: `PENDING` mesajlar `CANCELLED`; `WhatsAppConnection` silinir; `RecoveryCart`'larda `phone`, `customerFirstName` null + `anonymizedAt = now`; `OptOut` silinir; `FlowSettings.enabled = false`; `Merchant.uninstalledAt = now`.
  - Route: gövde JSON (`IkasWebhook`); `validateIkasWebhookSignature(body, clientSecret)` false → 401; `getParsedIkasWebhookData` ile çöz; `store/order/created` → `OrderCreatedPayload` eşle (`totalFinalPrice` alan adını introspect ile doğrula); `store/app/deleted` → `handleAppDeleted`; diğer scope'lar 200 + yok sayılır. İşleme hatası 500 döner (ikas tekrar dener).
- [ ] **Step 1: Failing tests:**
  - `recovers by cartId and cancels pending messages`
  - `recovers by customer when no cart matches the cartId`
  - `marks recoveredWithCoupon when the order used the cart coupon`
  - `is idempotent for a duplicate webhook`
  - `records an early order so a later capture does not track the cart` (önce `handleOrderCreated`, sonra `captureMerchantCarts` aynı `cartId`'yi listelese de mesaj yok)
  - `handleAppDeleted removes secrets and personal data`
  - Route: imzası geçersiz istek → 401.
- [ ] **Step 2:** FAIL. **Step 3:** Uygula. **Step 4:** PASS.
- [ ] **Step 5: Commit** — `feat(recovery): track recovered carts and handle app uninstall`

---

### Task 11: WhatsApp webhook — ret ve mesaj durumları

**Files:** Create `src/server/recovery/opt-out.ts` + test; `src/app/api/webhooks/whatsapp/[connectionKey]/route.ts` + route testi.

**Interfaces:**
- Consumes: Task 5 (`setSmsUnsubscribed`, `createIkasGateway`), Task 6 (`verifyMetaSignature`, `parseMetaWebhook`, `MetaClient.sendText`), Task 7 (`getAppSecretForConnectionKey`, `getMetaClientForMerchant`).
- Produces:
  ```ts
  export function isOptOutMessage(ev: { text: string | null; buttonPayload: string | null }): { optOut: boolean; source: 'BUTTON' | 'TEXT' | null };
  export async function applyOptOut(args: { merchantId: string; phone: string; source: 'BUTTON' | 'TEXT'; gw: IkasGateway | null; meta: MetaClient | null }): Promise<void>;
  export async function retryUnsyncedOptOuts(merchantId: string, gw: IkasGateway): Promise<number>;
  export async function applyStatusUpdate(merchantId: string, ev: { messageId: string; status: 'sent' | 'delivered' | 'read' | 'failed'; errorTitle: string | null }): Promise<void>;
  ```
- Kurallar (spec 6.9):
  - `applyOptOut`: telefon `normalizePhone`'dan geçer (Meta `905…` gönderir); `OptOut` upsert; bu telefona ait tüm `PENDING` mesajlar `CANCELLED`; ilgili `TRACKING` sepetler `SKIPPED/OPTED_OUT`; sepetlerden `customerId` bulunursa `gw.setSmsUnsubscribed` → başarılıysa `syncedToIkas = true`, değilse false kalır; ardından `meta.sendText({ body: 'Artık sepet hatırlatması almayacaksınız.' })` (hata yutulur, loglanır).
  - `retryUnsyncedOptOuts`: `syncedToIkas=false` kayıtları tekrar dener.
  - `applyStatusUpdate`: sıra `SENT < DELIVERED < READ`, yalnızca ileri gider; `failed` → `FAILED` + `error = errorTitle`. Bilinmeyen `messageId` sessizce yok sayılır.
  - Route GET: `connectionKey` yok → 404; `hub.mode === 'subscribe'` ve `hub.verify_token` eşleşirse `hub.challenge` düz metin 200 + `webhookVerifiedAt = now`; değilse 403.
  - Route POST: `connectionKey` yok → 404; App Secret yoksa veya `verifyMetaSignature(rawBody, header, secret)` false → 401; olayları işle (mesaj → `isOptOutMessage` → `applyOptOut`; status → `applyStatusUpdate`); 200.
- [ ] **Step 1: Failing tests:**
  - `isOptOutMessage`: payload `OPT_OUT` → BUTTON; `' DUR '`, `'Dur'`, `'İPTAL'`, `'iptal'`, `'STOP'` → TEXT; `'durum nedir'`, `'teşekkürler'`, `null` → false. (Küçük harf için `toLocaleLowerCase('tr-TR')`.)
  - `applyOptOut cancels pending messages, marks carts opted out and syncs to ikas`
  - `applyOptOut keeps the opt-out when the ikas update fails` (+ `retryUnsyncedOptOuts` sonra senkronlar)
  - `status updates never move backwards` (READ sonrası DELIVERED gelirse READ kalır)
  - Route: yanlış verify token → 403; doğru → challenge + `webhookVerifiedAt` dolu; geçersiz imza → 401; bilinmeyen `connectionKey` → 404.
- [ ] **Step 2:** FAIL. **Step 3:** Uygula. **Step 4:** PASS.
- [ ] **Step 5: Commit** — `feat(whatsapp): handle opt-outs and delivery statuses from meta webhook`

---

### Task 12: Panel verisi ve arayüz

**Files:**
- Create: `src/server/recovery/stats.ts` + test; `src/app/api/ikas/recovery/overview/route.ts`, `.../history/route.ts`; `src/components/recovery/{overview-tab,flow-tab,whatsapp-tab,history-tab,setup-checklist}.tsx`
- Modify: `src/app/dashboard/page.tsx`, `src/lib/api-requests.ts`

**Interfaces:**
- Consumes: Task 7 uç noktaları ve `ApiRequests.recovery.*`.
- Produces:
  ```ts
  export type OverviewStats = { capturedCarts: number; messagesSent: number; recoveredCarts: number; recoveredRevenue: number; recoveredWithCoupon: number; currencyCode: string };
  export async function getOverviewStats(merchantId: string, now: Date): Promise<OverviewStats>;   // son 30 gün; recovered* yalnızca stepsSent > 0; capturedCarts = TRACKING+RECOVERED+EXPIRED+SUPERSEDED (SKIPPED hariç)
  export type HistoryRow = { cartId: string; customerName: string | null; maskedPhone: string | null; totalPrice: number; currencyCode: string; status: CartStatus; skipReason: SkipReason | null; steps: Array<{ stepIndex: number; status: MessageStatus; sentAt: string | null; error: string | null }>; couponCode: string | null; recovered: boolean; lastActivityDate: string };
  export async function listHistory(merchantId: string, page: number, pageSize?: number): Promise<{ rows: HistoryRow[]; hasNext: boolean }>;   // varsayılan 20, lastActivityDate azalan
  ```
  `ApiRequests.recovery.getOverview(token)`, `ApiRequests.recovery.getHistory(token, page)`.
- UI (spec 6.1; önce `pnpm ui:check` ve `ikas-ui.md`):
  - Dashboard: seviye 1 solid `Tabs`: `Genel Bakış`, `Akış`, `WhatsApp`, `Mesaj Geçmişi`; sağda durum `Badge` (`Aktif` / `Kapalı` / `Bağlantı hatası`). Uygulama adı/logo yok. `AppBridgeHelper.closeLoader()` + `TokenHelpers` deseni; yükleniyor/hata durumları.
  - Genel Bakış: 5 istatistik + kurulum tamamlanmadıysa `setup-checklist` (WhatsApp bilgileri → Doğrula → Webhook → Şablonlar onaylı → Akışı aç); her madde ilgili sekmeye geçirir.
  - Akış: aç/kapat (409 nedenleri: `NOT_VERIFIED` → "Önce WhatsApp bağlantısını doğrulayın", `WEBHOOK_NOT_VERIFIED` → "Meta bildirim (webhook) kurulumunu tamamlayın", `TEMPLATE_NOT_APPROVED` → "Kullanılan şablonlar Meta onayı bekliyor"), adım listesi (gecikme saat+dakika, yalnızca onaylı şablonlar seçilebilir, indirim anahtarı yalnızca son adımda), indirim ayarları, sessiz saatler, minimum tutar, Kaydet.
  - WhatsApp: bağlantı formu (sır alanları boş; "kayıtlı: ••••1234"), Doğrula, test mesajı, webhook URL + verify token kopyala, App Secret alanı, webhook durumu, şablon listesi + "Şablonları Meta'ya gönder" + "Durumları yenile". Rehber adımları: Meta Business'ta uygulama oluştur → WhatsApp ürününü ekle → Telefon Numarası ID ve WhatsApp Business Hesap ID'yi kopyala → System User ile kalıcı erişim anahtarı üret (`whatsapp_business_messaging`, `whatsapp_business_management`) → Webhook'a URL ve doğrulama anahtarını gir, `messages` alanına abone ol → Uygulama ayarlarından App Secret'ı kopyala.
  - Mesaj Geçmişi: tablo + sayfalama; adım durumları `Badge`; atlama nedenleri Türkçe: `GUEST` Misafir, `NO_PHONE` Telefon yok, `NO_CONSENT` İzin yok, `BELOW_MIN` Tutar altında, `OPTED_OUT` Ret etti.
- [ ] **Step 1: Failing tests** (`stats.test.ts`): 30 günden eski sepet sayılmaz; mesaj gönderilmeden kurtarılan sepet `recoveredCarts`'a girmez; `listHistory` telefonu maskeler ve başka mağazanın kaydını döndürmez.
- [ ] **Step 2:** FAIL. **Step 3:** `stats.ts` + route'lar. **Step 4:** PASS.
- [ ] **Step 5:** Komponentleri yaz.
- [ ] **Step 6:** `pnpm lint && pnpm build` PASS. `pnpm dev` ile `/dashboard` açılıp token yokken hata durumunun düzgün göründüğü kontrol edilir (tam akış ikas mağazası olmadan denenemez; raporda belirt).
- [ ] **Step 7: Commit** — `feat(panel): add overview, flow, whatsapp and history screens`

---

### Task 13: Cron görevi, saklama süresi ve dağıtım

**Files:** Create `src/jobs/run-tick.ts` + `run-tick.test.ts`, `src/jobs/tick.ts`, `src/server/recovery/retention.ts` + test, `render.yaml`, `prisma/migrations/*` (ilk migration); Modify `README.md`, `.env.example`.

**Interfaces:**
- Consumes: Task 7 (`refreshLicence`), 8, 9, 11 (`retryUnsyncedOptOuts`).
- Produces:
  ```ts
  export async function anonymizeOldCarts(now: Date, retentionDays?: number): Promise<number>;   // retention.ts
  export type TickDeps = SendDeps & { now(): Date };
  export async function runTick(deps: TickDeps): Promise<{ locked: boolean; merchants: number; captureErrors: number; send: SendResult | null; anonymized: number }>;
  ```
- Kurallar:
  - `runTick` `pg_try_advisory_lock(727001)` alır; alamazsa `{ locked: false, merchants: 0, … }` döner. Kilit `finally`'de bırakılır (aynı bağlantıda — `$transaction` içinde `pg_try_advisory_xact_lock` de kabul).
  - Mağazalar: `uninstalledAt` null. Her mağaza ayrı try/catch: `licenceCheckedAt` 6 saatten eskiyse `refreshLicence`; `licenceActive && enabled && isCaptureDue` ise `captureMerchantCarts`; `retryUnsyncedOptOuts`. Hata `captureErrors++` ve loglanır (sır yok).
  - Ardından `sendDueMessages`.
  - `JobState['retention:lastRun']` bugünün (UTC) tarihi değilse `anonymizeOldCarts` ve tarihi yaz.
  - `tick.ts`: gerçek bağımlılıklarla (`gatewayFor = createIkasGateway(merchant.authorizedAppId)`, `metaFor = getMetaClientForMerchant`) `runTick`; özet tek satır JSON log; yalnızca DB bağlantısı gibi genel hatalarda çıkış kodu 1.
  - `anonymizeOldCarts`: `lastActivityDate < now - 90 gün` ve `anonymizedAt` null → `phone`, `customerFirstName`, `productSummary` null, `anonymizedAt = now`.
  - `render.yaml`: `web` servisi (build `pnpm install --frozen-lockfile && pnpm prisma:generate && pnpm build`, pre-deploy `pnpm prisma migrate deploy`, start `pnpm start`), `cron` (`schedule: "* * * * *"`, build aynı, start `pnpm job:tick`), `databases` (postgres). Env: `DATABASE_URL` DB'den; `ENCRYPTION_KEY`, `CLIENT_SECRET`, `SECRET_COOKIE_PASSWORD` `sync: false`; `NEXT_PUBLIC_*`, `META_GRAPH_API_VERSION`, `NODE_ENV=production`.
  - İlk migration: `pnpm prisma migrate dev --name init` (test kurulumu `db push` ile kalabilir).
- [ ] **Step 1: Failing tests:**
  - `runTick continues with other merchants when one gateway throws` (iki mağaza, biri hata → diğerinin sepeti yakalanır, `captureErrors: 1`)
  - `runTick does nothing when the advisory lock is held` (ayrı bağlantıda kilidi tut → `locked: false`)
  - `runTick skips capture for an inactive licence or a disabled flow`
  - `runTick runs retention once per day`
  - `anonymizeOldCarts clears personal fields after 90 days and leaves newer carts`
- [ ] **Step 2:** FAIL. **Step 3:** Uygula. **Step 4:** PASS.
- [ ] **Step 5:** `pnpm job:tick` yerelde (boş DB) hatasız biter ve özet basar.
- [ ] **Step 6:** README'ye: yerel kurulum (`pnpm db:up`, `.env`, `pnpm prisma migrate dev`, `pnpm dev`, `pnpm job:tick`), Render dağıtımı (`render.yaml`), `ikas.config.json`/OAuth yönlendirme adresinin canlı alan adına güncellenmesi, ikas Partners'ta abonelik planının tanımlanması, Meta tarafı kurulum özetinin panelde olduğu notu.
- [ ] **Step 7:** Kalite kapısı: `pnpm test && pnpm lint && pnpm build && pnpm audit --prod` (audit sonucunu raporla; yeni kritik/yüksek açık doğrudan bağımlılıktan geliyorsa dur ve bildir).
- [ ] **Step 8: Commit** — `feat(jobs): add minute tick, data retention and render deployment`
