# Epmark — Dizi Bölüm Takipçisi

Farklı web sitelerinde izlediğiniz dizilerin hangi sezon ve bölümde kaldığını otomatik olarak takip eden **Manifest V3** Chrome eklentisi.

[![Release](https://img.shields.io/github/v/release/erengunduzvar/epmark?label=S%C3%BCr%C3%BCm&color=blue)](https://github.com/erengunduzvar/epmark/releases/latest)
[![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4)](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)
[![Minimum Chrome](https://img.shields.io/badge/Chrome-116%2B-34A853)](https://www.google.com/chrome/)

---

## Özellikler

- **Seçici Site Takibi:** Eklenti yalnızca takip listenize eklediğiniz sitelerde çalışır. Aktif sekmedeki siteyi araç çubuğu penceresinden veya sağ tık menüsünden tek tıkla ekleyebilirsiniz.
- **Otomatik Bölüm İlerlemesi:**
  - Takip edilen bir sitede bölüm açtığınızda bölüm otomatik olarak **İzleniyor** şeklinde işaretlenir.
  - Sonraki bölüme (veya sonraki sezonun 1. bölümüne) geçtiğinizde bir önceki bölüm otomatik olarak **Bitirildi** durumuna geçer.
  - Eski bir bölüme geri döndüğünüzde ilerideki bölümler yanlışlıkla bitirilmez.
- **Ücretsiz TVMaze API & Çift Kayıt Önleme:**
  - Sayfa URL'si, `<title>`, `<h1>`, OpenGraph, breadcrumb ve JSON-LD (`TVEpisode`) sinyallerini okuyarak dizi adını ve bölüm bilgisini çıkarır.
  - API anahtarı gerektirmeyen ücretsiz **TVMaze API** üzerinden dizinin tekil kimliğini, alternatif adlarını (AKA — örn. *La Casa de Papel* / *Money Heist*, *Shingeki no Kyojin* / *Attack on Titan*) ve bölüm kataloğunu çeker.
  - Aynı diziyi farklı sitelerde farklı isim formatlarıyla izleseniz bile tek bir kayıt altında birleştirir.
  - Anime veya sezonsuz numaralandırmalarda (örn. `28. Bölüm`) TVMaze kataloğu üzerinden gerçek sezon/bölüme (`S02E03`) otomatik eşleme yapar.
- **Öncekileri İzlenmiş Say (Ortadan Başlama):** Takip etmeyi unuttuğunuz bir diziyi ortasından açtığınızda (örn. `S03E05`), sayfa içi bildirimden veya panelden tek tıkla önceki tüm bölümleri bitirildi sayabilir, bölüm matrisinde **Buraya Kadar Bitir** / `Shift + Tıkla` kullanabilir veya Ayarlar'dan tam otomatik hale getirebilirsiniz (hepsi tek tıkla geri alınabilir).
- **Popup + Kalıcı Yan Panel (Side Panel):** Hızlı kontrol için araç çubuğu açılır penceresi ve izlerken açık tutabileceğiniz Chrome Yan Paneli.
- **Geri Al, Manuel Düzenleme & Yedekleme:** Sayfa içi bildirimden veya Geçmiş sekmesinden tek tıkla geri alma, sezon/bölüm matrisinden elle işaretleme, TVMaze yeniden eşleştirme, dizi birleştirme ve JSON dışa/içe aktarma.

---

## Kurulum

> **Gereksinim:** Google Chrome **116 veya üzeri** (veya Chromium tabanlı tarayıcılar: Edge, Brave, Opera, Vivaldi).

### Yöntem 1: GitHub Releases Üzerinden Kurulum (Önerilen)

1. [**Son Sürüm (Releases)**](https://github.com/erengunduzvar/epmark/releases/latest) sayfasına gidin ve **`epmark-v1.1.0.zip`** dosyasını indirin.
2. İndirdiğiniz ZIP dosyasına sağ tıklayıp **Tümünü Ayıkla (Extract All)** diyerek kalıcı bir klasöre çıkarın *(ör. `Belgeler\Epmark`)*.
   > **Not:** Eklentiyi yükledikten sonra bu klasörü silmeyin; Chrome eklentiyi bu klasörden çalıştırır.
3. Chrome adres çubuğuna `chrome://extensions` yazıp **Enter**'a basın.
4. Sağ üst köşedeki **Geliştirici modu (Developer mode)** anahtarını açın.
5. Sol üstteki **Paketlenmemiş öğe yükle (Load unpacked)** butonuna tıklayın.
6. ZIP'ten çıkardığınız ve içinde `manifest.json` dosyasının bulunduğu klasörü seçin.
7. *(İsteğe bağlı)* Adres çubuğunun sağındaki yapboz (Uzantılar) simgesine tıklayıp **Epmark**'ı sabitleyin.

### Yöntem 2: Kaynak Koddan Kurulum

```bash
git clone https://github.com/erengunduzvar/epmark.git
```

Ardından `chrome://extensions` → **Geliştirici modu** → **Paketlenmemiş öğe yükle** adımlarını izleyerek proje içindeki **`extension`** klasörünü seçin.

---

## İlk Kullanım

1. Dizi izlediğiniz bir web sitesini açın.
2. Araç çubuğundaki **Epmark** simgesine tıklayın ve **"Bu Siteyi Ekle"** butonuna basın *(veya sayfada sağ tık → Epmark menüsünü kullanın)*.
3. Tarayıcının bu site için istediği erişim iznini onaylayın.
4. Artık o sitede bir bölüm açtığınızda Epmark ilerlemenizi otomatik olarak kaydeder.

---

## Gizlilik ve İzinler

- Tüm izleme geçmişiniz ve ayarlarınız yalnızca kendi tarayıcınızda (`chrome.storage.local`) saklanır; harici bir sunucuya veya üçüncü taraf analitik servisine gönderilmez.
- Dizi bilgilerini eşleştirmek için yalnızca herkese açık ve ücretsiz **TVMaze API** (`api.tvmaze.com`) sorgulanır.
- Site erişim izinleri (`optional_host_permissions`) yalnızca sizin eklediğiniz siteler için istenir.

---

## Geliştirme ve Test

Node.js **22+** gerektirir (harici bağımlılık yoktur):

```bash
npm run check
```

| Komut | Açıklama |
| --- | --- |
| `npm run validate` | Manifest V3, PNG ikon boyutları, CSP uyumluluğu ve sözdizimi kontrollerini çalıştırır. |
| `npm test` | Türkçe/İngilizce/Anime/SPA ayrıştırıcısı, TVMaze eşleme, çift kayıt önleme ve durum makinesi testlerini çalıştırır. |
| `npm run icons` | `extension/icons/` altındaki 16, 32, 48 ve 128 px PNG ikonlarını yeniden üretir. |
