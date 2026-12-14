# WhatsApp Sepet Hatırlatma — Tasarım

Tarih: 2026-12-14 · Sahibi: Cantek Dijital · Durum: Taslak (onay bekliyor)

## 1. Amaç ve neden

ikas uygulama mağazasında, aylık abonelikle birçok mağazaya satılacak bir uygulama. Bir müşteri sepetini doldurup
ödeme yapmadan ayrıldığında, mağazanın **kendi WhatsApp Business numarasından** müşteriye kademeli hatırlatmalar
gönderir; son hatırlatmada müşteriye özel, süreli bir indirim kodu verir. Amaç, mağazanın kaybedilen satışlarını geri
kazanmak ve mağaza sahibine bunun kaç satış / ne kadar ciro getirdiğini göstermek.

## 2. Hedefler, hedef olmayanlar, başarısızlık sayılacaklar

**Hedefler**
- Mağaza uygulamayı kurar, WhatsApp numarasını bağlar, akışı ayarlar ve başka bir şey yapmadan hatırlatmalar çalışır.
- Terk edilmiş sepet → en fazla 3 mesajlık kademeli akış → son mesajda kişiye özel indirim kodu.
- Sipariş gelince bekleyen mesajlar durur; kurtarılan sepet ve ciro panelde görünür.
- Tüm gönderilen mesajlar sayılır (ileride mesaj sınırlı plan eklenebilsin diye).

**Hedef olmayanlar (ilk sürümde yok)**
- Meta Embedded Signup ile tek tıkla WhatsApp bağlama (Cantek'in Meta Tech Provider onayı gelince eklenecek).
- Mesaj sayısına veya özelliğe göre farklı planlar (tek plan var).
- Müşteriden gelen WhatsApp yanıtlarını panelde gösterme / iki yönlü sohbet.
- Telefonu bilinmeyen misafir sepetleri için telefon yakalama (ör. vitrine script ekleme).
- SMS, e-posta gibi başka kanallar.

**Başarısızlık sayılacaklar (teknik olarak çalışsa bile)**
- İzni olmayan bir müşteriye mesaj gitmesi (İYS / KVKK riski mağazayı ve bizi bağlar).
- Aynı mesajın aynı müşteriye iki kez gitmesi veya sipariş verdikten sonra hatırlatma gitmesi.
- Gece yarısı mesaj gitmesi.
- Bir mağazanın verisinin / anahtarının başka bir mağazaya sızması.
- Mağazanın WhatsApp erişim anahtarının loglarda veya API yanıtlarında görünmesi.

## 3. Kısıtlar (araştırmayla bulunanlar)

- **ikas'ta "sepet terk edildi" webhook'u yok.** Webhook kapsamları: `store/order/created|updated`,
  `store/customer/*`, `store/product/*`, `store/stock/*`, `store/app/*`. Terk edilmiş sepetler
  `listAbandonedCheckouts` sorgusuyla periyodik olarak çekilmeli. Filtreler: `lastActivityDate`, `customerId`, `id`,
  `input.recoveryStatus` (`NOT_RECOVERED`/`RECOVERED`), `pagination`, `sort`.
- **Sepette telefon yok.** `Cart` alanları: `id, customerId, items, itemCount, totalPrice, currencyCode,
  lastActivityDate, status (ACTIVE|FREEZE|PASSIVE), storefrontRoutingId, salesChannelId…`. Telefon ve izin bilgisi
  `Customer` kaydında: `phone, isPhoneVerified, phoneSubscriptionStatus, smsSubscriptionStatus, firstName, preferredLanguage`.
- **İndirim kodu ikas'ta üretilebilir:** `createCampaign` (`hasCoupon, applicableCustomerIds, onlyUseCustomer,
  usageLimitPerCustomer, couponValidityPeriod, fixedDiscount, dateRange…`) ve `addCouponsToCampaign`
  (`campaignId, coupons, generateCoupons`). `Coupon` alanları: `code, applicableCustomerId, usageLimit, dateRange, usageCount`.
- **Sepet linki:** API'de hazır bir "sepete dön" linki yok. Vitrin alan adı `StorefrontRouting.domain` /
  `StorefrontDomain` üzerinden bulunur; link `https://<alan-adı>/cart` olur. Müşteri hesabına giriş yaptığında sepetini bulur.
- **WhatsApp:** Meta WhatsApp Cloud API. İşletmenin başlattığı mesajlar (24 saat penceresi dışı) yalnızca Meta'nın
  onayladığı **şablonlarla** gönderilebilir. Mesaj ücretini mağaza Meta'ya öder.
- **Hukuki:** Türkiye'de ticari elektronik ileti için İYS izni gerekir → yalnızca telefon/SMS izni "abone" olan
  müşterilere gönderilir.
- **Proje kuralları (`AGENTS.md`):** ikas GraphQL işlemleri `graphql-requests.ts` + `pnpm codegen` ile; API route'ları
  oturumu `getUserFromRequest` + `AuthTokenManager` ile doğrular; UI `@ikas` bileşen kitiyle ve `ikas-ui.md`
  kurallarına göre; tarayıcıdan ikas API'si çağrılmaz.
- **ikas uygulama izinleri (kurulumda seçildi):** Read/Write Campaigns, Customers, Inventories, Orders, Products,
  Write Storefront. Bu tasarım için yeterli.

## 4. Değerlendirilen yaklaşımlar

1. **Tek kod tabanı + zamanlanmış görev (SEÇİLDİ).** Next.js uygulaması paneli ve ikas OAuth'u sunar; aynı
   repodaki bir görev betiği Render Cron Job olarak her dakika çalışır, sepetleri çeker ve zamanı gelen mesajları
   gönderir. Veritabanı PostgreSQL. Artı: az parça, ucuz, anlaşılır; yüzlerce mağazaya yeter. Eksi: binlerce mağazada
   görevin işi bölmesi gerekir (sonradan eklenebilir).
2. **Next.js + Redis kuyruğu (BullMQ) + sürekli çalışan worker.** Saniye hassasiyeti ve yüksek hacim, ama ek Redis ve
   sürekli servis maliyeti/işletme yükü; bu ölçekte gereksiz.
3. **Vercel + dış zamanlayıcı (QStash).** Sunucu yönetimi yok, ama mantık iki servise dağılır ve uzun tarama işleri
   Vercel zaman sınırına takılabilir.

Kullanıcı 1'i seçti: dakikalık hassasiyet sepet hatırlatma için yeterli, maliyet ve karmaşıklık en düşük.

## 5. Kullanıcının verdiği kararlar

- Mesajlar **her mağazanın kendi WhatsApp Business numarasından**, Meta Cloud API ile gider.
- Akış **kademeli + indirim**: en fazla 3 mesaj, son mesajda kişiye özel indirim kodu.
- **Tek abonelik planı**, sınırsız kullanım (şablonun abonelik altyapısı kullanılır; plan ikas Partners'ta tanımlanır).
- Mimari: **yaklaşım 1** (tek kod tabanı + zamanlanmış görev, PostgreSQL, Render).
- Mesaj reddi: **her mesajda "Bir daha gönderme" butonu**; ret otomatik işlenir ve ikas'taki mesaj iznine yazılır
  (Meta webhook'u bu yüzden zorunlu, bkz. 6.9).

## 6. Tasarım

### 6.1 Mağaza tarafı deneyim (ikas paneli içindeki iframe)

Üst satır uygulama adı/logo içermez (ikas paneli çiziyor). Seviye 1 sekmeler:

```
[ Genel Bakış ] [ Akış ] [ WhatsApp ] [ Mesaj Geçmişi ]                 ● Aktif
```

- **Genel Bakış:** Son 30 gün: yakalanan terk edilmiş sepet, gönderilen mesaj, kurtarılan sepet, kurtarılan ciro,
  indirimle kurtarılan sepet. Kurulum tamamlanmadıysa (WhatsApp bağlı değil / şablon onaysız / akış kapalı) üstte
  adım adım kurulum kartı.
- **Akış:**
  - Aç/kapat anahtarı (varsayılan kapalı; WhatsApp doğrulanmadan açılamaz).
  - Adım listesi (1–3 adım). Her adım: "sepet terk edildikten X saat/dakika sonra", şablon seçimi, indirim içersin mi.
    İndirim yalnızca son adımda olabilir. Varsayılan: 1 sa / 24 sa / 48 sa (indirimli).
  - İndirim ayarları: yüzde veya sabit tutar, değer, kod geçerlilik süresi (varsayılan 48 saat), minimum sepet tutarı (opsiyonel).
  - Sessiz saatler: varsayılan 21:00–09:00 (Europe/Istanbul). Bu aralığa düşen mesaj aralığın sonuna ertelenir.
  - Minimum sepet tutarı (opsiyonel): altındaki sepetlere mesaj gönderilmez.
- **WhatsApp:**
  - Bağlantı formu: Telefon Numarası ID, WhatsApp Business Hesap ID (WABA ID), kalıcı erişim anahtarı (System User token).
    Yanında ekran görüntülü adım adım Meta rehberi.
  - "Doğrula" butonu: Meta API'den numarayı ve WABA'yı okur, görünen adı ve kalite durumunu gösterir; ardından
    mağazanın girdiği bir numaraya test şablon mesajı gönderir.
  - Bildirim (webhook) kurulumu: Panel, mağazaya özel webhook adresini ve doğrulama anahtarını (verify token) gösterir;
    mağaza bunları kendi Meta uygulamasına girer ve Meta uygulamasının "App Secret" değerini forma yapıştırır.
    Uygulama Meta'dan ilk doğrulama isteği gelince adımı "tamamlandı" işaretler. Bu adım tamamlanmadan akış açılamaz
    (ret butonu çalışmadan mesaj göndermemek için).
  - Şablonlar: Uygulama, önerilen Türkçe şablonları mağazanın WABA'sına tek tıkla gönderir (Meta onayına) ve onay
    durumlarını listeler (Onay bekliyor / Onaylandı / Reddedildi). Akışta yalnızca onaylı şablonlar seçilebilir.
- **Mesaj Geçmişi:** Sepet bazında liste: müşteri (ad + maskeli telefon), sepet tutarı, gönderilen adımlar ve
  durumları (gönderildi / iletildi / okundu / başarısız + neden / atlandı + neden), indirim kodu, sonuç (kurtarıldı mı).

### 6.2 Önerilen WhatsApp şablonları (Meta'ya gönderilecek, kategori MARKETING, dil tr)

- `sepet_hatirlatma_1`: "Merhaba {{1}}, {{2}} mağazasındaki sepetinde ürünlerin seni bekliyor: {{3}}. Sepetine
  dönmek için: {{4}}" — {{1}} ad, {{2}} mağaza adı, {{3}} ürün özeti (ör. "Mavi Gömlek ve 2 ürün daha"), {{4}} sepet linki.
- `sepet_hatirlatma_2`: daha kısa ikinci hatırlatma, aynı değişkenler.
- `sepet_indirim`: "… sana özel %{{x}} indirim kodun: {{kod}}, {{süre}} geçerli …" + sepet linki.

Link için şablonun URL butonu kullanılabilir; bu karar geliştiriciye bırakıldı (bkz. 7).

Her şablonda **"Bir daha gönderme" hızlı yanıt (quick reply) butonu** bulunur (bkz. 6.9).

**Şablon kapsamı [geliştirici kararı]:** Akışta yalnızca uygulamanın kendi şablonları kullanılır; değişkenler kodda
sabit eşlenir. Mağazanın WABA'sındaki başka şablonlar listelenmez. İlk sürümde yalnızca Türkçe şablon vardır,
`preferredLanguage` dikkate alınmaz.

### 6.3 Arka plan görevi (her dakika, Render Cron Job)

Görev iki aşamada çalışır; her aşama mağaza başına ayrı hata yakalar (bir mağazanın hatası diğerlerini durdurmaz).

**A. Yakalama (mağaza başına, en fazla 5 dakikada bir):** Akışı açık ve aboneliği aktif her mağaza için
`listAbandonedCheckouts` ile `recoveryStatus = NOT_RECOVERED` ve `lastActivityDate` son 7 gün içinde olan sepetleri
sayfalayarak çek. Her sepet için:
1. Daha önce kayıtlı değilse `RecoveryCart` kaydı oluştur (sepet id + merchant id benzersiz).
2. `customerId` yoksa → "atlandı: misafir" olarak işaretle.
3. Müşteriyi çek (aynı tur içinde önbellekle). Telefon yoksa → "atlandı: telefon yok".
   **İzin kuralı [geliştirici kararı, kullanıcı kontrol etmeli]:** İYS'de WhatsApp "MESAJ" kanalına girer; ikas'ta bunu
   `smsSubscriptionStatus` karşılar. Yalnızca `smsSubscriptionStatus` abone olan müşteriye gönderilir.
   `phoneSubscriptionStatus` (arama kanalı) ve `isPhoneVerified` aranmaz. Değilse → "atlandı: izin yok".
4. Minimum tutarın altındaysa → "atlandı: tutar".
5. **Müşteri başına sınır [geliştirici kararı]:** Aynı müşterinin aynı anda tek bir aktif akışı olur; yeni sepet
   gelirse eski akışın bekleyen mesajları iptal edilir, akış yeni sepetle baştan başlamaz, kaldığı adımdan devam eder.
   Bir müşteriye 30 günde en fazla bir indirim kodu verilir; kod hakkı dolmuşsa indirimli adım indirimsiz son
   hatırlatma şablonuyla gider.
6. Uygunsa akış adımlarını `lastActivityDate + gecikme` (sessiz saate göre ileri kaydırılmış) zamanlarıyla
   `ScheduledMessage` olarak planla.
7. **Gecikmiş adımlar [geliştirici kararı]:** Planlanan zamanı 60 dakikadan fazla geçmiş bir adım gönderilmez,
   "atlandı: gecikti" olarak işaretlenir. Böylece akış ilk açıldığında veya kesintiden sonra eski sepetlere aynı
   dakikada toplu mesaj gitmez.
8. Sepetin `lastActivityDate` değeri sonradan değişirse (müşteri geri döndü, sepeti değiştirdi), henüz gönderilmemiş
   adımların zamanı yeni tarihe göre yeniden hesaplanır.

**Ayar değişiklikleri [geliştirici kararı]:** Mesajlar gönderim anındaki güncel ayarları kullanır (şablon, indirim,
sessiz saat). Mağaza gecikmeleri veya sessiz saatleri değiştirirse `PENDING` mesajların zamanı yeniden hesaplanır.
Akış kapatılırsa bekleyen tüm mesajlar iptal edilir; yeniden açılınca yalnızca yeni yakalanan sepetler için planlama yapılır.

**B. Gönderim:** `sendAt <= şimdi` ve durumu `PENDING` olan mesajları al. Her biri için:
1. Mesajı atomik olarak `PENDING → SENDING` yap (çift gönderimi önler; aynı anda iki görev çalışsa bile).
2. Göndermeden hemen önce son kontrol: sepet hâlâ kurtarılmamış mı, müşteri izni hâlâ var mı, akış hâlâ açık mı,
   abonelik aktif mi. Değilse iptal et.
3. İndirimli adımsa: kişiye özel kupon üret (bkz. 6.4).
4. Meta Cloud API ile şablon mesajını gönder; dönen mesaj id'sini sakla, durumu `SENT` yap, mağazanın mesaj sayacını artır.
5. Hata: geçici hatalarda (ağ, 5xx, hız sınırı) en fazla 3 kez, artan aralıklarla tekrar dene; kalıcı hatalarda
   (geçersiz numara, şablon onaysız, token geçersiz) `FAILED` + neden. Token geçersizse mağazanın WhatsApp bağlantısını
   "hatalı" işaretle, akışı duraklat ve panelde uyarı göster.

### 6.4 İndirim kodu

- Mağazada ilk indirimli gönderimde uygulama kendi kampanyasını oluşturur (`createCampaign`, `hasCoupon: true`,
  başlık "WhatsApp Sepet Hatırlatma"), id'sini saklar. Mağaza indirim ayarını değiştirirse eski kampanya korunur
  (verilmiş kodlar geçerli kalsın), yenisi oluşturulur.
- Her müşteri için `addCouponsToCampaign` ile tek kod: `applicableCustomerId = müşteri`, `usageLimit = 1`,
  geçerlilik = ayarlanan süre. Kod formatı: `WA-XXXXXX`.
- Siparişte kod kullanılırsa sepet "indirimle kurtarıldı" sayılır.

### 6.5 Kurtarma takibi

- `store/order/created` webhook'una abone olunur (uygulama kurulumunda `saveWebhooks` ile). Webhook imzası
  `validateIkasWebhookSignature` ile doğrulanır.
- Siparişin müşterisi ile bekleyen bir `RecoveryCart` eşleşirse (aynı merchant + customerId, sepet son 7 gün içinde):
  bekleyen mesajlar iptal, sepet `RECOVERED`, sipariş tutarı ve kullanılan kupon kaydedilir. Eşleştirme sepet id ile
  yapılabiliyorsa o tercih edilir (bkz. 7).
- Ayrıca yakalama turunda `listAbandonedCheckouts` artık `NOT_RECOVERED` döndürmediği sepetler de kontrol edilerek
  webhook kaçırılsa bile bekleyen mesajlar iptal edilir.
- Sonuç ancak en az bir mesaj gönderildiyse "WhatsApp ile kurtarıldı" sayılır.

### 6.6 Abonelik

Şablondaki abonelik altyapısı kullanılır (`/subscription`, `get-merchant-licence`, `store/app/payment` webhook'u).
Lisans aktif değilse görev o mağaza için yakalama ve gönderim yapmaz; panelde "Planı Yönet" yönlendirmesi gösterilir
(buton panel başlığında, ikas'ın kendi butonu).

Uygulama kaldırılınca (`store/app/deleted`) o mağazanın bekleyen mesajları iptal edilir, WhatsApp anahtarı ve kişisel
veriler silinir.

### 6.7 Veri modeli (Prisma, PostgreSQL)

- `AuthToken` (mevcut).
- `Merchant`: merchantId, authorizedAppId, mağaza adı, vitrin alan adı, saat dilimi, lisans durumu, son yakalama zamanı.
- `WhatsAppConnection`: merchantId, phoneNumberId, wabaId, **şifrelenmiş** erişim anahtarı, görünen ad, durum
  (BAĞLI DEĞİL / DOĞRULANDI / HATALI), son doğrulama.
- `WhatsAppTemplate`: merchantId, ad, dil, Meta durumu, değişkenler.
- `FlowSettings`: merchantId, açık mı, adımlar (gecikme + şablon + indirim mi), indirim ayarları, sessiz saatler, min tutar, ikas kampanya id.
- `RecoveryCart`: merchantId, cartId, customerId, maskelenmemiş telefon (gönderim için), tutar, para birimi, ürün
  özeti, lastActivityDate, durum (TAKİPTE / ATLANDI + neden / KURTARILDI / SÜRESİ DOLDU), kurtaran sipariş id/tutar.
- `ScheduledMessage`: recoveryCartId, adım no, sendAt, durum (PENDING / SENDING / SENT / DELIVERED / READ / FAILED /
  CANCELLED), deneme sayısı, Meta mesaj id, hata nedeni, kupon kodu.
- `UsageCounter`: merchantId, ay, gönderilen mesaj sayısı.
- `OptOut`: merchantId, telefon (normalize), customerId, tarih, kaynak (buton / metin), ikas'a yazıldı mı.
- `WhatsAppConnection` ek alanları: connectionKey, verify token, **şifrelenmiş** App Secret, webhook doğrulandı mı.
- `CustomerDiscountGrant` (veya `ScheduledMessage` üzerinden sorgu): merchantId, customerId, kupon, tarih — 30 günde bir kod kuralı için.

Kişisel veri saklama: `RecoveryCart` kayıtları 90 gün sonra telefon/ad alanları silinerek anonimleştirilir.

### 6.8 Güvenlik

- WhatsApp erişim anahtarı veritabanında AES-256-GCM ile şifrelenir (anahtar ortam değişkeninde); hiçbir API
  yanıtına ve loga girmez, panelde yalnızca son 4 karakteri gösterilir.
- Tüm panel API'leri JWT'den gelen merchantId ile sorgu yapar; istemciden gelen merchantId'ye güvenilmez.
- Cron görevi uç noktası değil betik olarak çalışır; HTTP ile tetiklenen bir uç nokta eklenirse gizli anahtarla korunur.
- Telefonlar panel listelerinde maskelenir (`+90 5** *** 12 34`).

### 6.9 Mesaj reddi (opt-out) ve Meta bildirimleri — kullanıcı kararı

- Meta webhook'u **zorunlu**. Uç nokta: `/api/webhooks/whatsapp/[connectionKey]` — `connectionKey` mağazaya özel,
  tahmin edilemez bir anahtar. GET isteği verify token ile doğrulanır; POST istekleri mağazanın App Secret'ı ile
  `X-Hub-Signature-256` imzası doğrulanarak kabul edilir.
- Müşteri "Bir daha gönderme" butonuna basınca (veya "DUR", "STOP", "İPTAL" yazınca):
  1. O müşterinin bekleyen tüm mesajları iptal edilir.
  2. Uygulamanın kendi `OptOut` kaydına eklenir (merchantId + telefon); bu müşteriye bir daha mesaj planlanmaz.
  3. ikas'ta `updateCustomer` ile `smsSubscriptionStatus = NOT_SUBSCRIBED` yapılır; böylece mağazanın diğer
     kampanyaları da reddi görür. ikas güncellemesi başarısız olursa tekrar denenir; `OptOut` kaydı yine de geçerlidir.
  4. Müşteriye kısa bir onay yanıtı gönderilir ("Artık hatırlatma almayacaksınız") — 24 saat penceresi açık olduğu için
     şablonsuz gönderilebilir.
- Aynı webhook'tan mesaj durumları (iletildi / okundu / başarısız) da işlenir ve `ScheduledMessage` güncellenir.
- Uygunluk kontrolü ve gönderim öncesi son kontrol `OptOut` kaydına da bakar.

### 6.10 Altyapı

- Render: 1 web servisi (Next.js), 1 cron job (her dakika, aynı repo, `pnpm run job:tick` gibi bir betik),
  1 PostgreSQL. Ortam değişkenleri: mevcut `.env` alanları + `DATABASE_URL` (Postgres) + `ENCRYPTION_KEY`.
- Yerel geliştirme: Postgres (Docker veya yerel kurulum), görev elle veya döngüyle çalıştırılır.
- `ikas.config.json` ve OAuth yönlendirmeleri canlı alan adına göre güncellenir.

## 7. Geliştiriciye bırakılanlar

- Prisma şemasının ayrıntıları, indeksler, migration düzeni.
- Sepet linkinin şablonda gövde metni mi yoksa URL butonu mu olacağı; ürün özetinin tam formatı.
- Siparişi sepete bağlarken sepet id mi müşteri id mi kullanılacağı (order verisinde sepet id varsa onu tercih et).
- Görev içinde paralellik ve hız sınırı ayarları (ikas ve Meta limitlerine göre).
- Test stratejisi: zamanlama hesapları (sessiz saat, yeniden planlama), uygunluk kuralları ve çift gönderim koruması birim
  testlerle; ikas ve Meta çağrıları sahte istemcilerle.
- Panel ekranlarının ayrıntılı yerleşimi (`ikas-ui.md` kurallarına uyarak).
