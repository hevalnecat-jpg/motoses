# MotoSes — Motosiklet Grup Telsizi & Çift Yönlü AI Ses Filtresi

Motosiklet grup sürüşleri için **kurulumsuz (APK/App Store gerektirmeyen)**, **iPhone (Safari)** ve **Android (Chrome)** uyumlu, **WhatsApp grubundan tek linkle** katılınabilen gerçek zamanlı grup telsizi.

## Öne Çıkan Özellikler (1. Aşama — Net Ses)

- **Çift Yönlü Yapay Zekâ Ses Filtresi (RNNoise v0.2 WebAssembly):**
  - **Giden Ses (Senin Mikrofonun):** 80+ dB rüzgâr ve motor gürültüsü bastırma + yüksek/alçak geçiren rüzgâr filtreleri + insan sesi netleştirme EQ + akıllı sinir ağı VAD kapısı (konuşmuyorken grupta sıfır gürültü).
  - **Gelen Ses (Karşı Tarafın Kötü İnterkomu):** Gruptaki her sürücünün gelen sesi **senin telefonunda** ayrıca RNNoise v0.2 filtresinden geçirilir; kişi bazlı AI aç/kapa, ses seviyesi (%0–%200) ve susturma bulunur.
- **Sürüşe Özel Konuşma Modları:** `Otomatik (VOX)`, eldivenle kolay basılan dev butonlu `Bas-Konuş (PTT)` ve susunca kapanan `Tek Bas`.
- **Kask & İnterkom Profilleri:** `Agresif AI` (açık kask / rüzgârlı / ucuz interkom), `Standart` ve `Doğal HD` (Cardo / Sena).
- **AI Ses Filtresi Test Laboratuvarı:** Yola çıkmadan önce **90 km/h Motor & Rüzgâr Simülasyonu** ile **5 saniye Önce/Sonra (Ham vs AI Net Ses)** karşılaştırması.
- **Gidon İçin Ekran Açık Tutma (Screen Wake Lock):** Sürüş boyunca ekran kararmaz.
- **WhatsApp Tek Tıkla Davet:** `438.250` gibi frekans açıp doğrudan WhatsApp grubunda paylaşım.

## Yerel Çalıştırma

```bash
npm install
npm start
```

Tarayıcıda `http://localhost:3000` adresini açın.

## Testleri Çalıştırma

```bash
npm test
```

## İnternete Yayınlama (Ücretsiz HTTPS — iPhone & Android Grup Kullanımı İçin)

iPhone (Safari) ve Android (Chrome) tarayıcıları mobil internet üzerinden mikrofon erişimi için **HTTPS** gerektirir. Proje `render.yaml` ve `Dockerfile` ile tek tıkla yayına hazırdır:

- **Render.com:** Repoyu bağlayın (`render.yaml` otomatik algılanır) -> otomatik HTTPS adresiniz hazır.
- **Docker / Fly.io / Railway / VPS:** `Dockerfile` ile doğrudan container olarak çalıştırılabilir.
- Opsiyonel olarak çok sıkı mobil operatör NAT'ları için `TURN_URL`, `TURN_USER`, `TURN_PASS` ortam değişkenleri tanımlanabilir.
