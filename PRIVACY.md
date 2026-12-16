# Epmark — Gizlilik Politikası (Privacy Policy)

**Son Güncelleme:** 16 Aralık 2026  
**Geliştirici:** Eren Gündüzvar (`erengunduzvar/epmark`)

---

## Türkçe

### 1. Yerel Veri Saklama
Epmark, izleme geçmişinizi, dizi ve film listenizi, takip ettiğiniz web sitelerini, engellenen sohbet anahtarlarını ve ayarlarınızı **yalnızca kendi tarayıcınızda** (`chrome.storage.local` ve `chrome.storage.session`) saklar. Geliştiriciye ait bir sunucu, kullanıcı hesabı, analitik veya reklam takipçisi bulunmaz.

### 2. Seçici Site Erişimi
Eklenti tüm web sitelerine erişmez. Yalnızca sizin açıkça eklediğiniz ve tarayıcı izni verdiğiniz sitelerde (`optional_host_permissions`) sayfa başlığı ve bölüm/film bilgisini okumak için çalışır. İstediğiniz zaman siteyi listeden kaldırarak erişim iznini iptal edebilirsiniz.

### 3. Üçüncü Taraf Herkese Açık API Sorguları
Epmark, izleme deneyimini sağlamak için yalnızca aşağıdaki herkese açık servislere minimum düzeyde istek gönderir:
- **TVMaze API (`api.tvmaze.com`):** Yalnızca algılanan dizi adını göndererek poster, alternatif adlar ve bölüm listesini alır. Ziyaret ettiğiniz URL veya kişisel bilgi gönderilmez.
- **iTunes Search API (`itunes.apple.com`):** Yalnızca algılanan film adını göndererek poster, çıkış yılı ve süre bilgisini alır. Ziyaret ettiğiniz URL veya kişisel bilgi gönderilmez.
- **GitHub Releases API (`api.github.com/repos/erengunduzvar/epmark/releases/latest`):** Yalnızca yeni sürüm olup olmadığını kontrol eder; kullanıcı verisi göndermez.

### 4. İsteğe Bağlı Merkeziyetsiz Bölüm Sohbeti (Nostr)
Sohbet sekmesini kullandığınızda tarayıcınız herkese açık Nostr rölelerine bağlanır.
- Yalnızca **kendi isteğinizle yazdığınız mesajlar**, seçtiğiniz takma ad ve yerel olarak üretilen rastgele genel anahtarınız paylaşılır.
- Hangi web sitesinde izlediğiniz hiçbir zaman paylaşılmaz (oda kimliği yalnızca dizi/film kimliği ve bölüm numarasından tek yönlü karma ile üretilir).
- Sohbeti dilediğiniz zaman tek tıkla **Sessize Al** diyerek tamamen kapatabilir ve kendi gönderdiğiniz mesajlar için NIP-09 silme isteği gönderebilirsiniz.

### 5. Veri Paylaşımı ve Satışı
Epmark hiçbir kullanıcı verisini üçüncü taraflara **satmaz**, **kiralamaz** veya reklam/profilleme amacıyla kullanmaz.

### 6. İletişim
Gizlilikle ilgili sorularınız için: https://github.com/erengunduzvar/epmark/issues

---

## English

### 1. Local-Only Storage
Epmark stores your watched TV series, movies, episode progress, tracked websites, muted chat keys, and preferences **locally in your browser** (`chrome.storage.local` and `chrome.storage.session`). Epmark has no developer-operated backend servers, no user accounts, and no analytics or ad trackers.

### 2. Opt-In Site Access
Epmark does not access arbitrary websites. It only runs on websites you explicitly add and grant `optional_host_permissions` for. You can remove any site and revoke its permission at any time.

### 3. Public Metadata & Update Queries
- **TVMaze API (`api.tvmaze.com`):** Queries only the detected TV series title (never URLs or personal data) to retrieve posters, alternate titles, and episode lists.
- **iTunes Search API (`itunes.apple.com`):** Queries only the detected movie title (never URLs or personal data) to retrieve posters, release year, and runtime.
- **GitHub Releases API (`api.github.com/repos/erengunduzvar/epmark/releases/latest`):** Checks for newer extension versions without transmitting user data.

### 4. Optional Decentralized Episode Chat (Nostr)
If you choose to use the Chat tab, your browser connects to public Nostr relays. Only messages you explicitly send, your chosen nickname, and a locally generated random public key are published. The streaming website domain you are watching on is never shared. You can mute/disable chat at any time or send NIP-09 deletion requests for your own messages.

### 5. Data Sale & Transfer
Epmark does not sell, rent, or transfer user data to third parties for advertising, profiling, or any purpose unrelated to the extension's core functionality.

### 6. Contact
For privacy questions or support: https://github.com/erengunduzvar/epmark/issues
