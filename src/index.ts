import 'dotenv/config';
import crypto from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import { getWhitelistSet, initAccessControl, isFullAccess } from './accessControl';
import { DisplayManager } from './displayManager';
import { BrowserManager } from './browserManager';
import { createBot } from './bot';
import { closeDb, connectDb, getUserLanguage } from './db';
import { createServer, extractTelegramIdFromRequest } from './server';
import { isBlacklistedCached } from './blacklistCache';
import { t } from './i18n';
import { BOT_MESSAGE_OPTIONS } from './telegramOptions';

function getRequiredEnv(name: string): string {
  const val = process.env[name]?.trim();
  if (!val) {
    throw new Error(`Environment variable ${name} wajib diisi.`);
  }
  return val;
}

async function main() {
  const botToken = getRequiredEnv('BOT_TOKEN');
  const mongoUri = getRequiredEnv('MONGODB_URI');
  const mongoDbName = getRequiredEnv('MONGODB_DB');
  const webAppUrl = getRequiredEnv('WEBAPP_URL');
  const miniAppUrl = getRequiredEnv('MINI_APP_URL');
  const sourceCodeUrl = process.env.SOURCE_CODE_URL?.trim() || undefined;
  const portStr = getRequiredEnv('PORT');
  const port = Number(portStr);
  if (!Number.isFinite(port) || port <= 0) {
    throw new Error(`Environment variable PORT '${portStr}' tidak valid.`);
  }
  const profilesDir = process.env.BROWSER_PROFILES_DIR || '/data/profiles';

  const bootstrapWhitelistIds = (process.env.WHITELIST_TELEGRAM_IDS || '')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);

  await connectDb(mongoUri, mongoDbName);
  await initAccessControl(bootstrapWhitelistIds);

  const whitelistIds = getWhitelistSet();
  if (whitelistIds.size === 0) {
    throw new Error(
      'FATAL KEAMANAN: tidak ada whitelist user dan tidak ada owner/sudo. Tambahkan OWNER_TELEGRAM_ID/SUDO_TELEGRAM_IDS atau WHITELIST_TELEGRAM_IDS.'
    );
  }

  const displayManager = new DisplayManager([...whitelistIds]);
  const browserManager = new BrowserManager(profilesDir, displayManager);

  const bot = createBot(botToken, webAppUrl, miniAppUrl, sourceCodeUrl, browserManager);
  browserManager.setNotifier(async (telegramId, key, params) => {
    try {
      const lang = await getUserLanguage(telegramId);
      await bot.api.sendMessage(telegramId, t(lang, key, params), BOT_MESSAGE_OPTIONS);
    } catch (err: unknown) {
      console.error('[Notify] Gagal kirim notifikasi:', err);
    }
  });

  await browserManager.resumeActiveSessions();
  // Buat secret token 32 karakter untuk verifikasi update Telegram webhook
  const webhookSecret = crypto.createHash('sha256').update(botToken).digest('hex').substring(0, 32);

  const { app } = await createServer(botToken, browserManager, displayManager, isFullAccess, bot, webhookSecret);
  const server = http.createServer(app);

  // Dukung upgrade WebSocket untuk noVNC (/novnc/websockify) terisolasi per Telegram ID
  server.on('upgrade', async (req, clientSocket, head) => {
    if (req.url?.startsWith('/novnc')) {
      const tgId = await extractTelegramIdFromRequest(req, botToken, isFullAccess);
      if (!tgId) {
        console.warn(`[noVNC WebSocket] Ditolak: Akses tidak sah (${req.url})`);
        clientSocket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        clientSocket.destroy();
        return;
      }

      if (await isBlacklistedCached(tgId)) {
        console.warn(`[noVNC WebSocket] Ditolak: user blacklist (${tgId})`);
        clientSocket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        clientSocket.destroy();
        return;
      }

      try {
        await displayManager.ensureDisplay(tgId);
        const config = displayManager.getUserDisplayConfig(tgId);

        const targetSocket = net.connect(config.wsPort, '127.0.0.1', () => {
          const rewrittenUrl = req.url?.replace(/^\/novnc/, '') || '/';
          let rawReq = `${req.method} ${rewrittenUrl} HTTP/${req.httpVersion}\r\n`;
          for (let i = 0; i < req.rawHeaders.length; i += 2) {
            rawReq += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
          }
          rawReq += '\r\n';
          targetSocket.write(rawReq);
          if (head && head.length > 0) {
            targetSocket.write(head);
          }
          targetSocket.pipe(clientSocket);
          clientSocket.pipe(targetSocket);
        });

        targetSocket.on('error', (err) => {
          console.error(`[WebSocket Proxy Error] port ${config.wsPort}:`, err.message);
          clientSocket.destroy();
        });
        clientSocket.on('error', () => {
          targetSocket.destroy();
        });
      } catch (err) {
        console.error('[WebSocket Upgrade Error]', err);
        clientSocket.destroy();
      }
    }
  });

  server.listen(port, async () => {
    console.log(`[Server] Mini App & API berjalan di port ${port}`);

    // Daftarkan Webhook ke Telegram secara otomatis menggunakan WEBAPP_URL
    const webhookUrl = `${webAppUrl.replace(/\/$/, '')}/api/telegram/webhook`;
    try {
      await bot.api.setWebhook(webhookUrl, {
        drop_pending_updates: true,
        allowed_updates: ['message', 'callback_query'],
        secret_token: webhookSecret,
      });
      const botInfo = await bot.api.getMe();
      console.log(`[Bot] @${botInfo.username} aktif via Webhook (Hemat Resource): ${webhookUrl}`);

      // Bot API 10.5: Terapkan pengaturan keamanan bot programatik (nonaktifkan grup & inline mode)
      try {
        await (bot.api.raw as any).setMySettings({
          can_join_groups: false,
          supports_inline_queries: false,
        });
        console.log('[Bot] Programmatic settings (Bot API 10.5) aktif: can_join_groups=false, supports_inline_queries=false');
      } catch (settingsErr) {
        // Fallback aman jika Bot API server atau framework belum mengimplementasikan method 10.5
        console.warn('[Bot] Catatan: setMySettings dilewati/belum tersedia di environment ini.');
      }
    } catch (err) {
      console.error('[Bot] Gagal mendaftarkan webhook Telegram:', err);
    }
  });

  const shutdown = async () => {
    console.log('[System] Mematikan layanan...');
    await browserManager.closeAll();
    displayManager.stopAll();
    await closeDb();
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[Fatal]', err);
  process.exit(1);
});
