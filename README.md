# Telegram Remote Browser Bot

Bot Telegram (grammY) + Mini App untuk login web persisten dan menonton Twitch Drops di background, memakai Chrome headful di Xvfb per user dan noVNC untuk melihat layar browser. Sesi dan bookmark disimpan di MongoDB.

## Fitur

- Mini App Telegram: dashboard, layar browser remote (noVNC), riwayat/bookmark.
- Login web di browser server (mendukung 2FA & CAPTCHA), termasuk login Twitch via cookie `auth-token`.
- Menonton channel Twitch di background 24/7 dengan auto-resume setelah restart.
- Isolasi per Telegram ID: Xvfb (`:100+`), x11vnc (`5900+`), websockify/noVNC (`6080+`).

## Menjalankan

Local/development:

```bash
cp .env.example .env
# isi BOT_TOKEN, WEBAPP_URL, PORT, ALLOWED_TELEGRAM_IDS, MONGODB_URI
npm install
npm run build
npm start
```

Docker/Podman:

```bash
podman-compose pull
podman-compose up -d
```

Variabel wajib di `.env`:

- `BOT_TOKEN` — token bot dari @BotFather.
- `WEBAPP_URL` — URL HTTPS publik Mini App. Wajib HTTPS dan dapat diakses dari Telegram.
- `PORT` — port server Express (Mini App + API + proxy noVNC).
- `ALLOWED_TELEGRAM_IDS` — ID Telegram yang diizinkan, dipisah koma.
- `MONGODB_URI` — MongoDB lokal atau MongoDB Atlas.

Catatan: halaman Mini App sengaja menolak dibuka langsung di browser luar Telegram; buka lewat tombol Mini App di bot (`/start` atau `/status`).

## Issue Terbuka: Mini App tampak blank

**Status: Masih issue / belum terselesaikan (belum diverifikasi).**

**Gejala:** saat membuka Mini App di Telegram, halaman tampak blank (kosong) dan tidak ada proses lanjut atau respons berikutnya.

**Yang sudah diperiksa:**

- `rm -rf /ms-playwright/firefox-* /ms-playwright/webkit-* /ms-playwright/chromium-*` di `Containerfile` **bukan** penjelas untuk gejala ini. Baris itu menghapus browser bawaan Playwright; aplikasi memakai `channel: 'chrome'` (Chrome channel), bukan Chromium bawaan Playwright. Kalau Chrome hilang, gejala umumnya error saat navigasi atau layar VNC kosong, bukan halaman Mini App blank.
- Guard keamanan di `public/index.html` (commit `a01c0aa`) menolak halaman bila `Telegram.WebApp.initData` kosong dan tidak ada hash `tgWebAppData`, dan bisa menampilkan halaman 403 "Akses Ditolak" atau "Akses Terkunci". Karena yang dilaporkan murni blank, guard ini belum bisa dipastikan sebagai penyebab.
- Kemungkinan yang belum disingkirkan: error JavaScript sebelum halaman ter-render, blokir skrip, atau request ke server gagal/tidak terjadi. Belum diverifikasi.

**Langkah verifikasi:**

1. Buka `https://<WEBAPP_URL>/` langsung di browser. Bedakan antara halaman blank, layar 403/lock, dan halaman yang normal.
2. Cek log server (mis. `podman logs -f tg-remote-browser-bot`) apakah request `GET /` benar-benar masuk dan ada error.
3. Cek Network/Console di klien Telegram bila memungkinkan.
4. Pastikan tombol Mini App di bot memakai `WEBAPP_URL` yang benar; setelah mengubah env, restart container dan kirim `/start` ulang.

Issue ini belum diperbaiki dan belum dianggap fixed.