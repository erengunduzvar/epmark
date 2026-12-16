# Chrome Web Store Listing — Epmark — Dizi Bölüm Takipçisi

> Last Updated: 2026-12-16

## Store Listing

**Extension Name** [REQUIRED]
Epmark — Dizi Bölüm Takipçisi

**Short Description** [REQUIRED]
<!-- Max 132 characters -->
Farklı sitelerde izlediğiniz dizilerin kaldığınız bölümünü otomatik takip eder, yeni bölüme geçince öncekini bitirildi işaretler.

**Detailed Description** [REQUIRED]
Farklı sitelerde izlediğiniz dizilerin hangi sezon ve bölümde kaldığını otomatik olarak takip eden hafif bir dizi takipçisidir.

Öne çıkan özellikler:
İzin verdiğiniz sitelerde açtığınız bölüm sayfalarını otomatik olarak algılar ve kaldığınız yeri kaydeder.
Bir sonraki bölüme geçtiğinizde önceki bölümü otomatik olarak bitirildi olarak işaretler.
Farklı sitelerde farklı adlarla (ör. Money Heist / La Casa de Papel) izlediğiniz aynı diziyi tek kayıt altında birleştirir.
Sezon ve bölüm matrisi üzerinden ilerlemenizi görüntüleyebilir, elle düzenleyebilir veya tek tıkla geri alabilirsiniz.
Popup penceresi veya yan panel üzerinden izleme listenize, sitelerinize ve geçmişinize hızlıca ulaşabilirsiniz.
Tüm izleme verilerinizi JSON olarak dışa ve içe aktarabilirsiniz.

Nasıl kullanılır:
1. Dizi izlediğiniz bir siteyi açın ve uzantı simgesine tıklayın.
2. "Bu Siteyi Ekle" butonuna tıklayarak yalnızca o site için erişim izni verin.
3. Bölüm sayfalarını açtıkça ilerlemeniz otomatik olarak kaydedilir.

Gizlilik:
Epmark yalnızca sizin eklediğiniz sitelerde çalışır. İzleme geçmişiniz ve dizileriniz tamamen tarayıcınızda yerel olarak saklanır; hiçbir sunucuya veya üçüncü tarafa kullanıcı verisi gönderilmez.

**Category** [REQUIRED]
Productivity (veya Fun)

**Single Purpose** [REQUIRED]
Tracks which TV series season and episode the user is watching across user-selected websites and automatically marks prior episodes as completed.

**Primary Language** [REQUIRED]
Turkish

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `extension/icons/icon-128.png` |
| Screenshot 1 [REQUIRED] | 1280×800 or 640×400 | ⬜ Not created | |
| Screenshot 2 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Not created | |
| Screenshot 3 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Not created | |
| Small Promo Tile [RECOMMENDED] | 440×280 | ⬜ Not created | |
| Marquee Promo Tile | 1400×560 | ⬜ Not created | |

### Screenshot Notes
- Screenshot 1: Popup görünümü — aktif sekmede algılanan dizi + izleme listesi (Dizilerim sekmesi, sezon/bölüm ilerleme çubukları).
- Screenshot 2: Genişletilmiş sezon/bölüm matrisi + yan panel görünümü.
- Screenshot 3: Siteler sekmesi — site ekleme ve yalnızca seçilen siteler için izin yönetimi.

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `storage` | permissions | Stores the user's tracked websites, TV series progress, episode history, and preferences locally in the browser. |
| `tabs` | permissions | Reads the active tab's URL and title to identify whether the current site is in the user's tracked list and to let the user add the current site with one click. |
| `scripting` | permissions | Dynamically injects the episode detection script strictly on websites the user has explicitly added and granted optional host permission for. |
| `sidePanel` | permissions | Allows users to open their TV series tracker and episode matrix in Chrome's side panel while browsing. |
| `contextMenus` | permissions | Adds right-click menu shortcuts to open the Epmark side panel or add the current website to the tracked list. |
| `https://api.tvmaze.com/*` | host_permissions | Looks up public TV series titles, posters, and official episode lists from TVMaze to deduplicate shows watched under alternate titles across different websites. |
| `https://*/*`, `http://*/*` | optional_host_permissions | Requested on demand per specific domain only when the user explicitly adds a website they watch TV series on, so the extension never accesses untracked sites. |

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** No

<!-- Notes for reviewer:
- All watched shows, episodes, sites, and history are stored locally via chrome.storage.local and never leave the user's device.
- Only detected show titles (never URLs, browsing history, or user identifiers) are queried against the public TVMaze API (api.tvmaze.com) to fetch show posters and episode catalogs.
- No analytics, tracking pixels, accounts, or third-party data sharing exist. -->

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Privacy Policy

**Privacy Policy URL** [REQUIRED]
<!-- GitHub Pages, kişisel web siteniz veya herkese açık bir GitHub repo sayfası (örn. https://kullaniciadi.github.io/epmark/privacy) -->
_Eklenecek (yayınlamadan önce canlı URL girilmeli)_

## Distribution

**Visibility**: Public
**Regions**: All regions

## Developer Info

**Publisher Name** [REQUIRED]
_Adınız / geliştirici adınız_

**Contact Email** [REQUIRED]
_Aktif e-posta adresiniz_

**Support URL / Email** [RECOMMENDED]
_GitHub Issues veya destek e-postanız_

**Homepage URL** [RECOMMENDED]
_GitHub repo veya proje sayfası URL'niz_

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 1.0.0 | 2026-12-16 | İlk sürüm: otomatik bölüm algılama, TVMaze eşleştirme, sezon/bölüm matrisi, yan panel, JSON yedekleme | Draft |

## Review Notes

### Known Issues / Limitations
- `extension/manifest.json` içindeki `description` alanı şu an 139 karakter; Chrome Web Store'un 132 karakter sınırına uyması için yüklemeden önce kısaltılmalıdır.
- Paket ZIP dosyası yalnızca `extension/` klasörünün içeriğini içermelidir (`manifest.json` ZIP kök dizininde olacak şekilde).
