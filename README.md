# WhatsApp Sepet Hatırlatma (ikas uygulaması)

ikas mağazalarının terk edilmiş sepetlerine, mağazanın kendi WhatsApp Business numarasından kademeli hatırlatma ve son
adımda kişiye özel indirim kodu gönderen, abonelikli bir ikas uygulaması. Next.js 16 (panel + API), Prisma 7 + PostgreSQL 17
ve her dakika çalışan bir cron görevinden (`src/jobs/tick.ts`) oluşur.

## Mimari özeti

- `src/app` panel (iframe) ve API rotaları; `src/server/**` alan mantığı; `src/jobs/**` cron girişi.
- Cron (`pnpm job:tick`) her dakika: lisansı yeniler, kaydı eksik ikas webhook'larını yeniden kaydeder (15 dk'da bir),
  sepetleri yakalar (mağaza başına 5 dk), zamanı gelen mesajları gönderir (sessiz saatlere denk gelen geç mesajları
  sessiz saat bitimine erteler), günde bir kez 90 günden eski sepetlerin kişisel verilerini siler. Üst üste binmeyi Postgres advisory kilidi
  (`727001`) engeller.
- ikas ve Meta çağrıları yalnızca sunucudan yapılır; sırlar loglanmaz.

## Yerel kurulum

1. Bağımlılıklar: `pnpm install`
2. Veritabanı (Docker, Postgres 17; geliştirme `recovery` + test `recovery_test`): `pnpm db:up`
3. `.env` oluşturun: `.env.example` dosyasını kopyalayıp doldurun (`ENCRYPTION_KEY` için örnek komut dosyada yazıyor).
4. Şemayı uygulayın ve istemciyi üretin: `pnpm prisma:generate` ardından `pnpm prisma migrate dev`
5. Uygulama: `pnpm dev`
6. Cron çevrimini elle tetiklemek için: `pnpm job:tick` (tek satır JSON özet basar)
7. Testler: `pnpm test` (test veritabanı `DATABASE_URL_TEST` ile sıfırlanır; adı `_test` ile bitmelidir)

Diğer komutlar: `pnpm lint`, `pnpm build`, `pnpm codegen` (ikas GraphQL değişince), `pnpm ui:check` / `pnpm ui:sync`.

## Render ile dağıtım

`render.yaml` bir Blueprint'tir: `web` servisi, her dakika çalışan `cron` servisi ve `recovery-db` (PostgreSQL 17).

1. Render'da **New > Blueprint** ile bu repoyu bağlayın.
2. `sync: false` olan değişkenleri her iki serviste (web ve cron) panelden girin: `ENCRYPTION_KEY`, `CLIENT_SECRET`,
   `SECRET_COOKIE_PASSWORD`, `NEXT_PUBLIC_CLIENT_ID`, `NEXT_PUBLIC_DEPLOY_URL` (canlı alan adı, `https://...`).
   `DATABASE_URL` veritabanından otomatik gelir.
3. Web servisinin ön-dağıtım adımı `pnpm prisma migrate deploy` ile migration'ları uygular.
4. `ENCRYPTION_KEY` bir kez üretilip değiştirilmemelidir; değişirse kayıtlı WhatsApp anahtarları çözülemez.

## Canlıya alırken ikas ayarları

- `ikas.config.json` ve ikas Partners'taki uygulama kaydında OAuth yönlendirme adresini (`oauthRedirectPath`:
  `/api/oauth/callback/ikas`) ve uygulama adresini canlı alan adına güncelleyin; `NEXT_PUBLIC_DEPLOY_URL` aynı alan adı olmalıdır.
- ikas Partners'ta uygulamanın abonelik (ödeme) planını tanımlayın; lisans yalnızca etkin bir abonelik varken mesaj gönderir.
- Ödeme webhook adresi: `<alan adı>/api/webhooks/payment`.
- ikas webhook'ları (`store/order/created` ve `store/app/deleted`) uygulama yetkilendirilirken `<alan adı>/api/webhooks/ikas`
  adresine kaydedilir. ikas bu ikisini birlikte kabul etmezse yalnızca `store/order/created` kaydedilir ve bu durum loglanır
  (o durumda kaldırma temizliği webhook ile tetiklenmez). Kayıt başarısız olursa dakikalık görev en fazla 15 dakikada bir
  yeniden dener; kayıt tamamlanana kadar panelde akış açılamaz. `store/app/deleted` gelince bekleyen mesajlar iptal edilir,
  WhatsApp bağlantısı, opt-out kayıtları ve ikas erişim anahtarı silinir, sepetlerdeki kişisel veriler anonimleştirilir.

## Meta (WhatsApp Cloud API) kurulumu

Meta tarafındaki kurulum adımları (telefon numarası kimliği, WABA kimliği, kalıcı erişim anahtarı, App Secret, webhook adresi
ve doğrulama belirteci, şablon gönderimi) uygulamanın panelindeki **WhatsApp** sekmesinde adım adım anlatılır. Mağaza
sahibi bu bilgileri panelden girer; sır değerleri şifreli saklanır ve panelde yalnızca erişim anahtarının son 4 karakteri görünür.

## Veri saklama

Son etkinliği 90 günden eski sepetlerin telefon, ad ve ürün özeti alanları günlük olarak silinir (`anonymizedAt` işaretlenir);
toplam tutar ve durum gibi istatistik alanları kalır.
