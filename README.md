# Telegram Remote Browser Bot

A Telegram bot (grammY) + Mini App for persistent web login and background Twitch Drops watching. It uses per-user headful Chrome under Xvfb and noVNC to view the browser screen. Sessions and bookmarks are stored in MongoDB.

## Features

- Telegram Mini App: dashboard, remote browser screen (noVNC), history/bookmarks.
- Server-side web login (supports 2FA & CAPTCHA), including Twitch login via the `auth-token` cookie.
- 24/7 background Twitch channel watching with auto-resume after restart.
- Isolation per Telegram ID: Xvfb (`:100+`), x11vnc (`5900+`), websockify/noVNC (`6080+`).

## Running

Local/development:

```bash
cp .env.example .env
# fill in BOT_TOKEN, WEBAPP_URL, PORT, ALLOWED_TELEGRAM_IDS, MONGODB_URI
npm install
npm run build
npm start
```

Docker/Podman:

```bash
podman-compose pull
podman-compose up -d
```

Required `.env` variables:

- `BOT_TOKEN` — bot token from @BotFather.
- `WEBAPP_URL` — public HTTPS Mini App URL. Must be HTTPS and reachable from Telegram.
- `PORT` — Express server port (Mini App + API + noVNC proxy).
- `ALLOWED_TELEGRAM_IDS` — allowed Telegram IDs, comma-separated.
- `MONGODB_URI` — local MongoDB or MongoDB Atlas.

Note: Mini App pages intentionally reject being opened directly in a browser outside Telegram; open them through the Mini App button in the bot (`/start` or `/status`).

## Verified tests

- Local build (`npm run build`, `npm run typecheck`) and `podman build` from `Containerfile` with Playwright 1.66.1; smoke-tested headless and headful Chrome via Xvfb.
- `test-offline.sh` stack test: built image `localhost/fitra17/tg-remote-browser-bot:test-offline`, started with `compose.yaml` + `compose.test.yaml`, `/health` 200, Playwright 1.66.1, clean startup logs.
- Runtime: MongoDB connected, Telegram webhook registered, Mini App/API port 3003, Chrome/Xvfb/x11vnc/websockify running; Twitch sessions `watching` with heartbeat; auto-stop notifications sent.
- `/watch <offline channel>` → rejected with an offline message, no `watching` session created.
- `/watch <live channel>` → succeeded, `watching` session and heartbeat; `/stop` while live → `idle`/`about:blank`.
- Auto-stop on channel change/raid: verified; for example `hadi_ow` → `soapy?referrer=raid`, browser closed, Telegram notification sent.
- Webhook timeout extended to 30 seconds; slow `/watch` no longer causes the 10-second `Request timed out` crash (that case was tested).

## Not fully tested yet

- `/stop` while a channel is still offline/changed but before auto-stop runs (timing/race).
- A 2-hour test with a channel staying live, if you want to confirm the heartbeat keeps running.
- Manual `/stop` notification (unless you add it).

## Note: blank Mini App in other bots (not an issue in this repo)

**Status:** Not an issue in this repository. It occurs when opening the Mini App of another bot through `web.telegram.org/k/`; it has not been resolved or investigated in that other bot.

**Reported symptoms:**
1. The owner/allowed ID opens the Mini App of this repository.
2. They open `web.telegram.org/k/`.
3. They open another bot's Mini App (not this bot).
4. The other bot's Mini App appears blank and no further process/response follows.

**Current state of this repository:** This repository's Mini App runs normally — `/health` 200, webhook registered, Playwright 1.66.1, Chrome and VNC running for the active session. Do not attribute the blank screen in another bot to changes in this repository.

**Previous investigation notes (this repository):**
- The `rm -rf /ms-playwright/firefox-* /ms-playwright/webkit-* /ms-playwright/chromium-*` line in `Containerfile` is **not** the explanation for the blank page. That line removes Playwright's bundled browsers; the application uses `channel: 'chrome'` (Chrome channel), not Playwright's bundled Chromium. If Chrome were missing, the usual symptom would be an error during navigation or an empty VNC screen, not a blank Mini App page.
- The security guard in `public/index.html` (commit `a01c0aa`) rejects the page when `Telegram.WebApp.initData` is empty and there is no `tgWebAppData` hash; it can show a 403 "Access Denied" or "Access Locked". That does not explain a pure blank page in another bot.

**If this repository's Mini App is blank:**
1. Open `https://<WEBAPP_URL>/` directly in a browser; distinguish a blank page, a 403/locked page, and a normal page.
2. Check server logs (e.g. `podman logs -f tg-remote-browser-bot`) to see whether `GET /` arrives and whether there are errors.
3. Check the Network/Console in the Telegram client if possible.
4. Make sure the Mini App button uses the correct `WEBAPP_URL`; after changing the env, restart the container and send `/start` again.

The cause of the blank page in the other bot has not been determined (Telegram web K, that bot's Mini App, or that bot's configuration). It needs to be checked in that bot, not in this repository.

## Rich Messages

`/start` and `/status` send Telegram Rich Messages with embedded rich buttons: Open Mini App, Refresh (status), and Language. The Language button opens a rich 23-language menu (two per row); choosing a language edits that message into a rich confirmation with a Back button. `/start` uses a collapsible details section and a bordered command table ending with a Source Code rich button, plus separate Mini App and Language rich button rows. `/usage` sends a Rich Message with a bordered table for CPU, RAM, storage, process, active browser sessions, and uptime. `/rich` sends a demo Rich Message with a table and collapsible details. Buttons use `<tg-button-row>` / `<tg-button>`, not the classic inline keyboard.

## Languages

The bot and Mini App support 23 languages, using the same language menu flow as `donghuabot-full`:

- Telegram: the **Language** button on `/start` and `/status` (no `/language` command).
- Mini App: the language selector in the top bar.
- Stored per user in MongoDB; if no choice is saved, the device language is used when supported.
- Fallback: English (`en`) for missing keys or unsupported languages.

Supported codes: `id`, `en`, `ms`, `zh`, `zht`, `ja`, `ko`, `ru`, `uk`, `es`, `pt`, `pt_pt`, `fr`, `de`, `it`, `tr`, `ro`, `ar`, `fa`, `hi`, `ml`, `kk`, `uz`.

## License

GNU General Public License v3.0 (`GPL-3.0-only`). See [LICENSE](LICENSE).