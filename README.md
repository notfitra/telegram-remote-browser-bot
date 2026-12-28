# Telegram Remote Browser Bot

A Telegram bot + Mini App that runs a real browser on a server. You can log in to websites from Telegram, watch Twitch channels in the background, and view the browser screen remotely through the Mini App.

Sessions and bookmarks are stored per Telegram user in MongoDB.

## Features

- **Mini App dashboard** — start/stop background browsing, watch Twitch, open a saved site, and view the remote browser screen.
- **Server-side login** — sign in to websites from the server, including 2FA and CAPTCHA where supported. Twitch can also be signed in with an auth-token cookie.
- **Background Twitch watching** — keep watching a channel while you close Telegram; the server browser keeps running.
- **Remote browser screen** — view the active browser through noVNC and interact with it.
- **Per-user isolation** — each Telegram user gets their own browser profile and virtual display. Display slots are assigned dynamically so users whose IDs differ by 1000 cannot collide.
- **Persistent sessions** — logged-in profiles and bookmarks can be saved and reused.
- **Language support** — Telegram UI available in 23 languages; choose it from the Language button on `/start`.

## Requirements

- A Telegram account.
- A bot token from [@BotFather](https://t.me/BotFather).
- Node.js and npm, or Docker/Podman.
- MongoDB, either local or MongoDB Atlas.
- A public HTTPS URL for the Mini App. It must be reachable from Telegram.

## Quick start

### Docker / Podman

```bash
# Adjust the command to your runtime if needed.
podman-compose pull
podman-compose up -d
```

### Podman profiles and permissions

Both start scripts bind-mount the host folder `./profiles` to `/data/profiles` inside the container. The container runs as UID/GID `1001`, so the scripts also run:

```bash
mkdir -p profiles
podman unshare chown -R 1001:1001 profiles
```

This fixes the common rootless Podman error `EACCES: permission denied` when the bot tries to create a profile directory.

- `./start.sh` and `./stop.sh` use `compose.yaml` (local MongoDB).
- `./start-atlas.sh` and `./stop-atlass.sh` use `compose.atlas.yaml` (MongoDB Atlas; no local Mongo service).
- `./profiles` contains browser cookies/login sessions. Do not commit it; it is ignored by git.
- `./stop.sh` / `./stop-atlass.sh` stop/remove containers but keep `./profiles` for future logins.
- `./clean.sh` removes containers/images and runs a Podman prune; it does not remove `./profiles`. It also does not delete MongoDB data (Atlas data is external; the local Mongo volume is not removed by that prune command by default).

### From source

```bash
cp .env.example .env
# edit .env and fill in the values below
npm install
npm run build
npm start
```

## Configuration

Required or important environment variables:

- `BOT_TOKEN` — token from @BotFather.
- `WEBAPP_URL` — public HTTPS URL of the Mini App. It must be reachable from Telegram and is also used for the webhook/API.
- `MINI_APP_URL` — Mini App link from BotFather (usually `https://t.me/<bot>/<app>`), used by `url` buttons.
- `SOURCE_CODE_URL` — optional public URL of the source code used by `/start`.
- `PORT` — port for the web server (Mini App, API, and noVNC proxy).
- `MONGODB_URI` — MongoDB connection string (local or Atlas).
- `ALLOWED_TELEGRAM_IDS` — existing whitelist Telegram IDs. This value is only read once to seed the database; after that, whitelist users are managed in the Mini App.
- `OWNER_TELEGRAM_ID` — bot owner. Set explicitly; tidak otomatis memakai ID pertama dari `ALLOWED_TELEGRAM_IDS`.
- `SUDO_TELEGRAM_IDS` — comma-separated sudo IDs. Sudo users can manage Whitelist, Blacklist, and revenue/admin functions in the Mini App and are exempt from antiflood/auto-blacklist.

Mini App pages are intended to be opened inside Telegram. They reject direct browser access, so open them through the Mini App button in the bot (`/start` or `/status`).

## Plans & Telegram Stars

- Owner/sudo can create, edit, activate/deactivate, and delete plans in the Mini App **Plans & Billing** page.
- Plans are database records (`name`, `description`, `priceStars`, `durationDays`, `active`), not hardcoded values.
- Users choose a plan and press **Subscribe**; the bot sends a Telegram Stars invoice (`XTR`).
- Access is granted only after `successful_payment`; the subscription is stored with an expiry and extended on renewal.
- Deleting a plan does not delete existing subscription records.

## Access and permissions

- **owner / sudo** — full access plus admin: whitelist/blacklist management, revenue/refunds, plan management, and admin browser controls.
- **whitelist** — full access to their own browser/session; no payment required. Whitelisted users are stored in the `whitelist` collection and managed through `/api/whitelist`.
- **subscriber** — full access to their own browser/session while an active subscription is valid. Access ends when the subscription expires.
- **pending** — not whitelisted and not actively subscribed; they can only view plans/billing and pay. They cannot open the browser, `/novnc`, or admin pages.
- **blacklist** — blocked from the bot and Mini App, including `/novnc` and WebSocket connections.

Both whitelist and subscriber users can use their own browser, Twitch watching, cookies, bookmarks, language settings, and `/novnc` for their own session. They are **not** admins and cannot open another user's browser.

Owner/sudo can open active browser sessions of other users from **Active Browsers** in the Mini App. The server enforces this with `/api/admin/sessions` and `/api/admin/novnc-token`; non-admins get `403`.

`/novnc` is allowed for owner, sudo, whitelist, and active subscribers. Pending users receive `403`. VNC tokens are issued per Telegram user and are valid for 24 hours; a leaked token can still be used by anyone who has it until it expires, so do not share tokens.

The bot reads/writes the `whitelist` collection and `/api/whitelist`; it does **not** read `allowed_users` or run database migration. If MongoDB is empty, seed whitelist IDs via `ALLOWED_TELEGRAM_IDS` or the Mini App admin page; owner/sudo still work from environment variables.

## Revenue / Stars

- Owner/sudo can open **Revenue** in the Mini App to see income, outcome, and balance from `getStarTransactions`.
- Income is incoming Stars (e.g. user invoice payments); outcome is outgoing Stars (e.g. refunds and Fragment withdrawals).
- Incoming user transactions have a **Refund** button that calls `refundStarPayment`.

## Using the bot

1. Open the bot in Telegram and send `/start`.
2. Open the Mini App from the bot's buttons.
3. Log in to the website or Twitch channel you want.
4. Leave the browser running in the background if you want the session to continue.

Useful commands:

| Command | What it does |
| --- | --- |
| `/watch <channel>` | Watch a Twitch channel in the background. |
| `/open <url>` | Open a website in the background. |
| `/token <auth_token>` | Log in to Twitch quickly with an auth token. |
| `/cookie <url> <cookie>` | Log in to a site with cookies or cookie JSON. |
| `/status` | Show current browser/session status, with a button that opens the browser view directly. |
| `/usage` | Show a Usage prompt; pressing it edits the message to server CPU, RAM, storage, process, and uptime. A Back button returns to the prompt. |
| `/stop` | Stop watching; the saved login profile stays. |
| `/logout` | Log out and delete the browser profile/data. |

The `/start` menu has buttons for the Mini App and language. `/status` has buttons for the browser view and refresh; `/usage` uses a Usage button that edits the message into the usage output, plus a Back button.

## Languages

The bot and Mini App support 23 languages. Choose the language from the Language button on `/start`; if no choice is saved, the device language is used when supported, with English as the fallback.

## Troubleshooting

- **Mini App is blank:** open it through the Mini App button in Telegram, not directly in a browser. Check that `WEBAPP_URL` is public HTTPS and correct, then restart the bot/container and send `/start` again.
- **Check the server logs** after sending `/start` or opening the Mini App; look for request errors or a missing webhook.
- **Nothing happens:** confirm the Telegram user ID is in `ALLOWED_TELEGRAM_IDS` and the bot token is valid.
- **Browser not starting:** confirm MongoDB is reachable and the container/service has enough resources.

## To do

1. **Payment via Gram Bot API widget** — currently disabled on the production server, so the payment flow cannot be tested yet.

## Issues

Use GitHub Issues for bugs, setup problems, and feature requests. Include the bot command/action, your Telegram user ID if relevant, the Mini App URL, and relevant server logs. Do not post tokens, cookies, or credentials.

## Security

- Keep `BOT_TOKEN` and `MONGODB_URI` private.
- Restrict the bot with `ALLOWED_TELEGRAM_IDS`.
- Use HTTPS for the Mini App and keep dependencies updated.
- Rotate exposed tokens or cookies immediately.
- Report suspected vulnerabilities privately through GitHub Security Advisories rather than opening a public issue.

## License

GNU General Public License v3.0 (`GPL-3.0-only`). See [LICENSE](LICENSE).