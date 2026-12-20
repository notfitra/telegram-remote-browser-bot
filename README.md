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

## Catatan: Mini App blank di bot lain (bukan issue repo ini)

**Status:** Bukan issue repo ini. Muncul saat membuka Mini App milik bot lain melalui `web.telegram.org/k/`; belum terselesaikan/diperiksa di bot tersebut.

**Gejala yang dilaporkan:**
1. Pemilik/ID yang diizinkan membuka Mini App (repo ini).
2. Buka `web.telegram.org/k/`.
3. Buka bot lain yang memiliki Mini App (bukan bot ini).
4. Mini App bot lain tampil blank dan tidak ada proses lanjut/respons berikutnya.

**Kondisi repo ini saat ini:** Mini App repo ini berjalan normal — `/health` 200, webhook terdaftar, Playwright 1.66.1, Chrome dan VNC berjalan untuk sesi yang dipakai. Jadi jangan mengaitkan blank di bot lain dengan perubahan repo ini.

**Catatan investigasi sebelumnya (repo ini):**
- `rm -rf /ms-playwright/firefox-* /ms-playwright/webkit-* /ms-playwright/chromium-*` di `Containerfile` **bukan** penjelas blank. Baris itu menghapus browser bawaan Playwright; aplikasi memakai `channel: 'chrome'` (Chrome channel), bukan Chromium bawaan Playwright. Kalau Chrome hilang, gejala umumnya error saat navigasi atau layar VNC kosong, bukan halaman Mini App blank.
- Guard keamanan di `public/index.html` (commit `a01c0aa`) menolak halaman bila `Telegram.WebApp.initData` kosong dan tidak ada hash `tgWebAppData`, dan bisa menampilkan 403 "Akses Ditolak" atau "Akses Terkunci". Itu tidak menjelaskan blank murni pada bot lain.

**Kalau Mini App repo ini ternyata blank:**
1. Buka `https://<WEBAPP_URL>/` langsung di browser; bedakan blank, layar 403/lock, dan halaman normal.
2. Cek log server (mis. `podman logs -f tg-remote-browser-bot`) apakah request `GET /` masuk dan ada error.
3. Cek Network/Console di klien Telegram bila memungkinkan.
4. Pastikan tombol Mini App memakai `WEBAPP_URL` yang benar; setelah mengubah env, restart container dan kirim `/start` ulang.

Penyebab blank di bot lain belum dipastikan (klien web K, Mini App bot tersebut, atau konfigurasi bot itu). Perlu dicek di bot itu, bukan di repo ini.