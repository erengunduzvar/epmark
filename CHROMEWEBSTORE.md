# Chrome Web Store Listing — Epmark — Dizi ve Film Takipçisi

> Last Updated: 2026-12-16 (v1.4.2)

## Store Listing

**Extension Name** [REQUIRED]
Epmark — Dizi ve Film Takipçisi

**Short Description** [REQUIRED]
<!-- Max 132 characters (current: 131 chars) -->
Farklı sitelerde izlediğiniz dizi bölümlerini ve filmleri otomatik takip eder, sonraki bölüme geçince öncekini bitirildi işaretler.

**Detailed Description** [REQUIRED]
Farklı web sitelerinde izlediğiniz dizilerin hangi sezon ve bölümde kaldığını ve izlediğiniz filmleri otomatik olarak takip eden hafif bir izleme takipçisidir.

Öne çıkan özellikler:
- Seçici Site Takibi: Yalnızca izin verip eklediğiniz sitelerde çalışır; açtığınız bölüm veya film sayfalarını otomatik olarak algılar.
- Otomatik Bölüm İlerlemesi: Bir sonraki bölüme veya yeni sezona geçtiğinizde bir önceki bölümü otomatik olarak bitirildi işaretler.
- Ortadan Başlama (Öncekileri Bitir): Takip etmeyi unuttuğunuz bir diziyi ortasından açtığınızda tek tıkla önceki tüm bölümleri bitirildi sayabilir veya bölüm matrisinde dilediğiniz yere kadar toplu işaretleyebilirsiniz.
- Otomatik Film Takibi: İzlediğiniz filmleri ayrı bir kütüphanede toplar, poster, yıl ve süre bilgilerini eşleştirir.
- Çift Kayıt Önleme: Aynı diziyi veya filmi farklı sitelerde farklı isimlerle (ör. Money Heist / La Casa de Papel) izleseniz bile tek kayıt altında birleştirir.
- İsteğe Bağlı Bölüm ve Film Sohbeti: Aynı bölümü veya filmi izleyen diğer izleyicilerle üye olmadan sohbet edebilir, spoiler gizleyebilir, kendi mesajlarınızı silebilir, kullanıcı engelleyebilir veya sohbeti tamamen sessize alabilirsiniz.
- Popup, Yan Panel ve Yedekleme: Araç çubuğu penceresi veya yan panel üzerinden listenizi yönetin, tek tıkla geri alın ve tüm verilerinizi JSON olarak yedekleyin.

Nasıl kullanılır:
1. Dizi veya film izlediğiniz bir siteyi açın ve Epmark simgesine tıklayın.
2. "Bu Siteyi Ekle" butonuna tıklayarak yalnızca o site için erişim izni verin.
3. Bölüm veya film sayfalarını açtıkça ilerlemeniz otomatik olarak kaydedilir.

Gizlilik:
Epmark yalnızca sizin eklediğiniz sitelerde çalışır. İzleme geçmişiniz, dizileriniz ve filmleriniz tarayıcınızda yerel olarak saklanır; hiçbir sunucuya veya üçüncü tarafa kullanıcı verisi satılmaz veya paylaşılmaz.

**Category** [REQUIRED]
Productivity (veya Entertainment / Fun)

**Single Purpose** [REQUIRED]
Automatically tracks TV series episodes and movies the user watches across user-selected websites, deduplicating titles and organizing watch progress locally.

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
- Screenshot 1: Popup görünümü — aktif sekmede algılanan dizi + izleme listesi (`Diziler` sekmesi, ilerleme çubuğu).
- Screenshot 2: `Filmler` sekmesi veya genişletilmiş sezon/bölüm matrisi + "Öncekileri Bitir" özelliği.
- Screenshot 3: Yan panelde `Sohbet` sekmesi + `Siteler` izin yönetimi.

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `storage` | permissions | Stores the user's tracked websites, TV series and movie progress, watch history, chat preferences, and local cache in the browser. |
| `tabs` | permissions | Reads the active tab's URL and title to check if the current website is in the user's tracked list and to let the user add the current site with one click. |
| `scripting` | permissions | Dynamically injects the page detection script strictly on websites the user has explicitly added and granted optional host permission for. |
| `sidePanel` | permissions | Allows users to open their series/movie tracker and episode chat in Chrome's side panel while browsing. |
| `contextMenus` | permissions | Adds right-click menu shortcuts to open the Epmark side panel or add the current website to the tracked list. |
| `https://api.tvmaze.com/*` | host_permissions | Looks up public TV series titles, posters, alternate titles, and episode lists from TVMaze to deduplicate shows watched across different websites. |
| `https://itunes.apple.com/*` | host_permissions | Looks up public movie metadata (poster, release year, runtime, canonical ID) from the iTunes Search API to deduplicate movies watched across different websites. |
| `https://api.github.com/repos/erengunduzvar/epmark/*` | host_permissions | Checks the public GitHub Releases endpoint for newer extension version announcements when users install outside the store. |
| `https://*/*`, `http://*/*` | optional_host_permissions | Requested on demand per specific domain only when the user explicitly adds a website they watch series or movies on, so the extension never accesses untracked sites. |

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** No (watch history and settings are stored strictly locally; only user-authored messages sent voluntarily in the optional public Nostr chat are broadcast to public relays).

<!-- Notes for reviewer:
- All watched shows, movies, episodes, sites, and history are stored locally via chrome.storage.local and never leave the user's device.
- Only detected show/movie titles (never URLs, browsing history, or user identifiers) are queried against public TVMaze (api.tvmaze.com) and iTunes (itunes.apple.com) APIs.
- Optional episode/movie chat connects directly to public Nostr relays only when the user opens the Chat tab (can be muted/disabled at any time); streaming site domains are never shared.
- No analytics, tracking pixels, accounts, or third-party data sharing exist. -->

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Privacy Policy

**Privacy Policy URL** [REQUIRED]
https://github.com/erengunduzvar/epmark/blob/main/PRIVACY.md

## Distribution

**Visibility**: Public (veya Unlisted)
**Regions**: All regions

## Developer Info

**Publisher Name** [REQUIRED]
Eren Gündüzvar

**Contact Email** [REQUIRED]
_Chrome Web Store hesabınızdaki aktif e-posta adresiniz_

**Support URL** [RECOMMENDED]
https://github.com/erengunduzvar/epmark/issues

**Homepage URL** [RECOMMENDED]
https://github.com/erengunduzvar/epmark

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 1.4.2 | 2026-12-16 | Ayarlar dişli çark ikonu, `nullnull` arayüz düzeltmesi, GitHub sürüm kontrolü | Ready for CWS |
| 1.3.1 | 2026-12-16 | Akıllı açılış sekmesi (Sohbet / Filmler / Diziler) | Released on GitHub |
| 1.3.0 | 2026-12-16 | Otomatik film takibi (iTunes API), film sohbet odaları | Released on GitHub |
| 1.2.0 | 2026-12-16 | Merkeziyetsiz Nostr + Hash-Chain sohbet, NIP-09 mesaj silme, engelleme, sessize alma | Released on GitHub |
| 1.1.0 | 2026-12-16 | Ortadan başlama için "Öncekileri Bitir" ve "Buraya Kadar Bitir" | Released on GitHub |
| 1.0.0 | 2026-12-16 | İlk sürüm: otomatik bölüm algılama, TVMaze eşleştirme, sezon/bölüm matrisi, yan panel | Released on GitHub |

## Upload Package Checklist
- [x] Upload ZIP: `dist/epmark-v1.4.2.zip` (`manifest.json` at ZIP root, zero `.git/`, `node_modules/`, or docs inside)
- [x] `manifest.json` `description` is 131 chars (within 132-char CWS limit)
- [x] Live Privacy Policy URL: https://github.com/erengunduzvar/epmark/blob/main/PRIVACY.md
- [ ] At least 1 screenshot at `1280×800` or `640×400` PNG/JPEG (24-bit, no alpha)
