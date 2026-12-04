# MotoSes v2 — Çift Yönlü AI Sesli Grup Telsizi & Canlı Konvoy Haritası

Motosiklet grup sürüşleri için **kurulumsuz (APK/App Store gerektirmeyen)**, **iPhone (Safari)** ve **Android (Chrome)** uyumlu, **WhatsApp grubundan tek linkle** katılınabilen gerçek zamanlı grup telsizi ve canlı konvoy haritası.

## 1. Aşama — Çift Yönlü AI Net Ses Telsizi

- **Çift Yönlü Yapay Zekâ Ses Filtresi (RNNoise v0.2 WebAssembly):**
  - **Giden Ses (Senin Mikrofonun):** 80+ dB rüzgâr ve motor gürültüsü bastırma + rüzgâr kesici filtreler + insan sesi netleştirme EQ + akıllı sinir ağı VAD kapısı (konuşmuyorken grupta sıfır gürültü).
  - **Gelen Ses (Karşı Tarafın Kötü İnterkomu):** Gruptaki her sürücünün gelen sesi senin telefonunda ayrıca RNNoise v0.2 filtresinden geçirilir; kişi bazlı AI aç/kapa, ses seviyesi (%0–%200) ve susturma bulunur.
- **Sürüşe Özel Konuşma Modları:** `Otomatik (VOX)`, eldiven dostu `Bas-Konuş (PTT)` ve susunca kapanan `Tek Bas`.
- **Kask & İnterkom Profilleri:** `Agresif AI`, `Standart` ve `Doğal HD` (Cardo / Sena).
- **AI Ses Filtresi Test Laboratuvarı:** **90 km/h Motor & Rüzgâr Simülasyonu** ile **5 saniye Önce/Sonra (Ham vs AI Net Ses)** karşılaştırması.

## 2. Aşama — Canlı Konvoy Haritası & Hassas Mesafe Modülü

- **Tek Tuşla Aktif / Pasif Konum Takibi:** Eldiven dostu anahtar ile konum paylaşımını istediğin an **Aktif** veya **Pasif** yapabilme; pasif modda cihazın GPS dinlemesi anında kapatılır ve diğer sürücülere durum bildirilir.
- **Dinamik Sürüş Lideri ↔ En Gerideki Kişi Hattı:** Sabit "artçı" rolü olmadan, o an Sürüş Liderine en uzak kalan aktif katılımcı dinamik olarak tespit edilir ve harita üzerinde Lider ↔ En Gerideki Kişi hattı çizilir.
- **4 Aşamalı Motosiklet GNSS Kalman Filtresi & WGS-84 Mesafe Ölçümü:**
  - Baz istasyonu sapmalarını ve bina/köprü yansıması GPS sıçramalarını süzen, tünel çıkışlarında otomatik kilitlenen ve 1 Hz paket faz farklarını senkronize eden Kalman filtresi.
  - Harita üzerinde, **1B Konvoy Mesafe Hattında** ve sıralı listede (`1. Katılımcı: 100 m`, `2. Katılımcı: 150 m`, ..., `En Geride: 600 m`) milimetre altı **WGS-84 Vincenty** elipsoid mesafe hesabı.
- **Harita Üzerinde Telsiz & PTT Mini-Çubuğu:** Harita ekranından ayrılmadan kimin konuştuğunu görme ve tek dokunuşla Bas-Konuş / Sustur kontrolü.
- **6 Sürücülü Konvoy Test Simülatörü:** Yola çıkmadan `Normal Dizilim`, `Sollama (Dinamik Artçı Değişimi)`, `+135m GPS Sıçraması` ve `Kopma (>1.3 km)` senaryolarını canlı test etme.

## Yerel Çalıştırma ve Test

```bash
npm install
npm test
npm start
```

Tarayıcıda `http://localhost:3000` adresini açın.

## Yayınlama (GitHub Pages & Bulut Sunucu)

- **GitHub Pages (Sunucusuz HTTPS):** `public/` dizini doğrudan statik olarak yayınlanır; ses ve canlı konvoy konum sinyalleşmesi `EMQX` + `HiveMQ` yedekli sunucusuz **MQTT over WSS** üzerinden şifreli oda izolasyonuyla çalışır.
- **Render / Docker / VPS:** `render.yaml` ve `Dockerfile` ile kendi Node.js WebSocket sunucunuz üzerinde çalıştırılabilir.
