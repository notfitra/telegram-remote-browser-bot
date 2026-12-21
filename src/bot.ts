import { Bot, InlineKeyboard } from 'grammy';
import { BrowserManager } from './browserManager';
import { getWatchSession } from './db';
import { formatUptime, getSystemStats } from './systemStats';

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function createBot(
  token: string,
  webAppUrl: string,
  browserManager: BrowserManager,
  allowedIds: number[]
): Bot {
  const bot = new Bot(token);

  bot.use(async (ctx, next) => {
    if (!ctx.from || !allowedIds.includes(ctx.from.id)) {
      const safeId = ctx.from?.id ? escapeHtml(String(ctx.from.id)) : 'Unknown';
      await ctx.reply(
        `⛔ <b>Akses Ditolak</b>\nAkun Telegram Anda (ID: <code>${safeId}</code>) belum terdaftar di whitelist bot ini.\n\nHubungi pemilik server untuk menambahkan Telegram ID Anda ke dalam file <code>.env</code>.`,
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        }
      );
      return;
    }
    await next();
  });

  bot.command('start', async (ctx) => {
    const keyboard = new InlineKeyboard().webApp(
      'Buka Remote Browser & Twitch',
      webAppUrl
    );

    await ctx.reply(
      [
        '<b>Remote Browser & Twitch Drops Bot</b>',
        '',
        'Gunakan Mini App untuk:',
        '1. Login ke Twitch atau situs web lain langsung di browser server (mendukung 2FA & CAPTCHA).',
        '2. Memilih channel Twitch atau situs lain lalu menutup Mini App — browser server tetap berjalan di background.',
        '',
        'Perintah cepat:',
        '• /watch &lt;channel&gt; — Tonton channel Twitch di background',
        '• /open &lt;url&gt; — Buka situs web bebas di background 24/7',
        '• /token &lt;auth_token&gt; — Login instan Twitch via cookie (bebas blokir)',
        '• /cookie &lt;url&gt; &lt;cookie&gt; — Login instan situs apa pun via cookie / JSON',
        '• /status — Cek status sesi aktif Anda',
        '• /usage — Cek pemakaian RAM &amp; CPU server real-time',
        '• /stop — Hentikan sesi tonton (profil login tetap tersimpan)',
        '• /logout — Logout penuh &amp; hapus profil browser + data di MongoDB',
      ].join('\n'),
      {
        parse_mode: 'HTML',
        reply_markup: keyboard,
        link_preview_options: { is_disabled: true },
      }
    );
  });

  bot.command('watch', async (ctx) => {
    if (!ctx.from) return;
    const channel = ctx.match?.trim();
    if (!channel) {
      await ctx.reply('Contoh penggunaan: <code>/watch shroud</code>', {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
      });
      return;
    }

    const safeChannel = escapeHtml(channel);
    await ctx.reply(`Membuka channel Twitch <b>${safeChannel}</b> di background...`, {
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
    });

    try {
      const state = await browserManager.watchTwitchChannel(
        ctx.from.id,
        channel,
        ctx.from.username
      );
      const safeTarget = escapeHtml(state.channelName || channel);
      await ctx.reply(
        `Berhasil! Browser server kini menonton <b>${safeTarget}</b>.\nAnda dapat menutup Telegram dan progres tontonan tetap berjalan.`,
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await ctx.reply(`Gagal membuka channel: ${escapeHtml(msg)}`, {
        link_preview_options: { is_disabled: true },
      });
    }
  });

  bot.command('token', async (ctx) => {
    if (!ctx.from) return;
    const token = ctx.match?.trim();
    if (!token) {
      await ctx.reply(
        'Format perintah:\n<code>/token &lt;auth-token_twitch&gt;</code>\n\n<i>Contoh: Salin nilai cookie "auth-token" dari twitch.tv di browser Anda lalu kirim ke sini.</i>',
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        }
      );
      return;
    }

    await ctx.reply('Memasang token login Twitch ke browser server...', {
      link_preview_options: { is_disabled: true },
    });
    try {
      await browserManager.setTwitchAuthToken(ctx.from.id, token);
      await ctx.reply(
        '✅ <b>Berhasil Login ke Twitch!</b>\nBrowser Anda sekarang sudah masuk ke akun Twitch Anda.',
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await ctx.reply(`Gagal login via token: ${escapeHtml(msg)}`, {
        link_preview_options: { is_disabled: true },
      });
    }
  });

  bot.command('cookie', async (ctx) => {
    if (!ctx.from) return;
    const match = ctx.match?.trim();
    if (!match) {
      await ctx.reply(
        [
          '<b>Format perintah /cookie:</b>',
          '<code>/cookie &lt;url&gt; &lt;cookie&gt;</code>',
          '',
          '<b>Contoh 1 (Format name=value):</b>',
          '<code>/cookie https://kick.com session_token=abc123456</code>',
          '',
          '<b>Contoh 2 (Beberapa cookie):</b>',
          '<code>/cookie https://kick.com auth=xyz; session=123</code>',
          '',
          '<b>Contoh 3 (Format JSON dari ekstensi Cookie-Editor):</b>',
          '<code>/cookie https://site.com [{"name":"auth","value":"xyz"}]</code>',
        ].join('\n'),
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        }
      );
      return;
    }

    const firstSpace = match.indexOf(' ');
    if (firstSpace === -1) {
      await ctx.reply(
        'Format salah. Sertakan nilai cookie setelah URL.\nContoh: <code>/cookie https://kick.com auth=123</code>',
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        }
      );
      return;
    }

    const url = match.substring(0, firstSpace).trim();
    const cookieData = match.substring(firstSpace + 1).trim();

    await ctx.reply(`Memasang cookie untuk <code>${escapeHtml(url)}</code> ke browser server...`, {
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
    });

    try {
      const state = await browserManager.setCustomCookies(ctx.from.id, url, cookieData);
      await ctx.reply(
        `✅ <b>Berhasil memasang cookie!</b>\nBrowser server kini membuka <code>${escapeHtml(state.currentUrl)}</code>.`,
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await ctx.reply(`Gagal memasang cookie: ${escapeHtml(msg)}`, {
        link_preview_options: { is_disabled: true },
      });
    }
  });

  bot.command('open', async (ctx) => {
    if (!ctx.from) return;
    const url = ctx.match?.trim();
    if (!url) {
      await ctx.reply('Contoh penggunaan: <code>/open https://kick.com/nama</code>', {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
      });
      return;
    }

    await ctx.reply(`Membuka <code>${escapeHtml(url)}</code> di background...`, {
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
    });

    try {
      const state = await browserManager.openUrl(ctx.from.id, url, {
        username: ctx.from.username,
        watchInBackground: true,
      });
      await ctx.reply(
        `Berhasil! Browser server kini menjalankan <code>${escapeHtml(state.currentUrl)}</code> di background.`,
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await ctx.reply(`Gagal membuka URL: ${escapeHtml(msg)}`, {
        link_preview_options: { is_disabled: true },
      });
    }
  });

  bot.command('status', async (ctx) => {
    if (!ctx.from) return;
    const live = browserManager.getState(ctx.from.id);
    const dbDoc = await getWatchSession(ctx.from.id);

    const formattedHeartbeat = dbDoc?.lastHeartbeatAt
      ? escapeHtml(dbDoc.lastHeartbeatAt.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })) + ' WIB'
      : null;

    const statusText = [
      '<b>Status Browser Server</b>',
      `• Status: <b>${escapeHtml(live.status.toUpperCase())}</b>`,
      `• URL Aktif: <code>${escapeHtml(live.currentUrl)}</code>`,
      live.channelName ? `• Channel: <b>${escapeHtml(live.channelName)}</b>` : null,
      formattedHeartbeat ? `• Heartbeat terakhir: ${formattedHeartbeat}` : null,
    ]
      .filter(Boolean)
      .join('\n');

    const keyboard = new InlineKeyboard().webApp('Buka Mini App', webAppUrl);
    await ctx.reply(statusText, {
      parse_mode: 'HTML',
      reply_markup: keyboard,
      link_preview_options: { is_disabled: true },
    });
  });

  bot.command(['usage', 'stats'], async (ctx) => {
    const stats = await getSystemStats(browserManager.getActiveSessionCount());
    const msg = [
      '<b>Monitor Resource Server</b>',
      `• CPU: <b>${stats.cpuUsagePercent}%</b> (${stats.cpuCores} core, load 1m: ${stats.loadAvg1m})`,
      `• RAM Terpakai: <b>${stats.memUsedMB} MB / ${stats.memTotalMB} MB</b> (${stats.memUsagePercent}%)`,
      `• RAM Tersisa: <b>${stats.memFreeMB} MB</b>`,
      `• Storage Terpakai: <b>${stats.diskUsedGB} GB / ${stats.diskTotalGB} GB</b> (${stats.diskUsagePercent}%)`,
      `• Storage Tersisa: <b>${stats.diskFreeGB} GB</b>`,
      `• Proses Node.js (RSS): <b>${stats.processRssMB} MB</b>`,
      `• Browser Aktif: <b>${stats.activeBrowserSessions} sesi</b>`,
      `• Uptime Bot: <b>${formatUptime(stats.uptimeSeconds)}</b>`,
    ].join('\n');

    await ctx.reply(msg, {
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
    });
  });

  bot.command('stop', async (ctx) => {
    if (!ctx.from) return;
    const state = await browserManager.stopWatching(ctx.from.id);
    const reason = state.lastError
      ? `\n\nAlasan: ${escapeHtml(state.lastError)}`
      : '';
    await ctx.reply(
      `Sesi tonton dihentikan.${reason}\n\nProfil login Anda tetap tersimpan di server.`,
      {
        link_preview_options: { is_disabled: true },
      }
    );
  });

  bot.command('logout', async (ctx) => {
    if (!ctx.from) return;
    const result = await browserManager.logoutAndPurge(ctx.from.id, true);
    await ctx.reply(
      [
        '<b>Logout berhasil.</b>',
        '• Browser ditutup &amp; cookie/profil login dihapus dari server.',
        `• Data MongoDB dihapus: ${result.deletedSessions} sesi, ${result.deletedBookmarks} bookmark.`,
      ].join('\n'),
      {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
      }
    );
  });

  bot.catch((err) => {
    console.error('[grammY Error]', err);
  });

  return bot;
}
