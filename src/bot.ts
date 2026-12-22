import { Bot, InlineKeyboard, type Context } from 'grammy';
import { BrowserManager } from './browserManager';
import { getWatchSession, getUserLanguage, setUserLanguage } from './db';
import { formatUptime, getSystemStats } from './systemStats';
import { t, type Lang } from './i18n';
import { LANG_OPTIONS } from './i18n/languages';

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function languageKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  for (const option of LANG_OPTIONS) {
    keyboard.text(`${option.flag} ${option.label}`, option.callback);
  }
  return keyboard;
}

async function langFor(ctx: Context): Promise<Lang> {
  if (!ctx.from) return 'en';
  try {
    return await getUserLanguage(ctx.from.id, ctx.from.language_code);
  } catch (err) {
    console.error('[i18n] getUserLanguage failed:', err);
    return 'en';
  }
}

async function showLanguageMenu(
  ctx: Context,
  current: Lang,
  fromCallback = false
): Promise<void> {
  const text = [
    `<b>${escapeHtml(t(current, 'lang.title'))}</b>`,
    '',
    escapeHtml(t(current, 'lang.selectPrompt')),
  ].join('\n');

  if (fromCallback) {
    await ctx.editMessageText(text, { reply_markup: languageKeyboard() });
  } else {
    await ctx.reply(text, {
      reply_markup: languageKeyboard(),
      link_preview_options: { is_disabled: true },
    });
  }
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
      return;
    }
    await next();
  });

  bot.command('start', async (ctx) => {
    if (!ctx.from) return;
    const lang = await langFor(ctx);

    const keyboard = new InlineKeyboard()
      .webApp(t(lang, 'common.open'), webAppUrl)
      .text(t(lang, 'common.language'), 'lang_menu');

    const lines = [
      `<b>${escapeHtml(t(lang, 'start.title'))}</b>`,
      '',
      escapeHtml(t(lang, 'start.intro')),
      `1. ${escapeHtml(t(lang, 'start.step1'))}`,
      `2. ${escapeHtml(t(lang, 'start.step2'))}`,
      `3. ${escapeHtml(t(lang, 'start.step3'))}`,
      '',
      t(lang, 'start.cmdWatch').length ? `• /watch ${t(lang, 'start.cmdWatch')}` : '',
      `• /open ${t(lang, 'start.cmdOpen')}`,
      `• /token ${t(lang, 'start.cmdToken')}`,
      `• /cookie ${t(lang, 'start.cmdCookie')}`,
      `• /status — ${t(lang, 'start.cmdStatus')}`,
      `• /usage — ${t(lang, 'start.cmdUsage')}`,
      `• /stop — ${t(lang, 'start.cmdStop')}`,
      `• /logout — ${t(lang, 'start.cmdLogout')}`,
    ].filter(Boolean);

    await ctx.reply(lines.join('\n'), {
      parse_mode: 'HTML',
      reply_markup: keyboard,
      link_preview_options: { is_disabled: true },
    });
  });

  bot.command('language', async (ctx) => {
    if (!ctx.from) return;
    const lang = await langFor(ctx);
    await showLanguageMenu(ctx, lang);
  });

  bot.callbackQuery('lang_menu', async (ctx) => {
    if (!ctx.from) return;
    const lang = await langFor(ctx);
    await ctx.answerCallbackQuery();
    await showLanguageMenu(ctx, lang, true);
  });

  for (const option of LANG_OPTIONS) {
    bot.callbackQuery(option.callback, async (ctx) => {
      if (!ctx.from) return;
      const lang = option.code;
      try {
        await setUserLanguage(
          ctx.from.id,
          lang,
          ctx.from.language_code,
          ctx.from.first_name ?? null,
          ctx.from.username ?? null
        );
        await ctx.answerCallbackQuery(t(lang, 'lang.changed'));
        await ctx.editMessageText(
          [
            escapeHtml(t(lang, 'lang.changed')),
            '',
            escapeHtml(t(lang, 'lang.nowIn', { language: option.label })),
          ].join('\n'),
          { reply_markup: languageKeyboard() }
        );
      } catch (err) {
        console.error(`${option.callback} failed:`, err);
        await ctx.answerCallbackQuery(t('en', 'errors.dbError'));
      }
    });
  }

  bot.command('watch', async (ctx) => {
    if (!ctx.from) return;
    const lang = await langFor(ctx);
    const channel = ctx.match?.trim();
    if (!channel) {
      await ctx.reply(
        `${escapeHtml(t(lang, 'watch.usageLead'))}\n/watch CHANNEL`,
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        }
      );
      return;
    }

    const safeChannel = escapeHtml(channel);
    await ctx.reply(
      t(lang, 'watch.opening', { channel: safeChannel }),
      {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
      }
    );

    try {
      const state = await browserManager.watchTwitchChannel(
        ctx.from.id,
        channel,
        ctx.from.username
      );
      const safeTarget = escapeHtml(state.channelName || channel);
      await ctx.reply(
        t(lang, 'watch.success', { target: safeTarget }),
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await ctx.reply(
        t(lang, 'watch.error', { error: escapeHtml(msg) }),
        {
          link_preview_options: { is_disabled: true },
        }
      );
    }
  });

  bot.command('token', async (ctx) => {
    if (!ctx.from) return;
    const lang = await langFor(ctx);
    const token = ctx.match?.trim();
    if (!token) {
      await ctx.reply(
        `${escapeHtml(t(lang, 'token.usageLead'))}\n/token AUTH_TOKEN`,
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        }
      );
      return;
    }

    await ctx.reply(t(lang, 'token.installing'), {
      link_preview_options: { is_disabled: true },
    });
    try {
      await browserManager.setTwitchAuthToken(ctx.from.id, token);
      await ctx.reply(t(lang, 'token.success'), {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await ctx.reply(t(lang, 'token.error', { error: escapeHtml(msg) }), {
        link_preview_options: { is_disabled: true },
      });
    }
  });

  bot.command('cookie', async (ctx) => {
    if (!ctx.from) return;
    const lang = await langFor(ctx);
    const match = ctx.match?.trim();
    if (!match) {
      await ctx.reply(
        [
          `<b>${escapeHtml(t(lang, 'cookie.usageLead'))} /cookie URL COOKIE</b>`,
          '',
          escapeHtml(t(lang, 'cookie.usageDesc')),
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
        [
          escapeHtml(t(lang, 'errors.invalidCookie')),
          '',
          `${escapeHtml(t(lang, 'cookie.usageLead'))} /cookie URL COOKIE`,
        ].join('\n'),
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        }
      );
      return;
    }

    const url = match.substring(0, firstSpace).trim();
    const cookieData = match.substring(firstSpace + 1).trim();

    await ctx.reply(
      t(lang, 'cookie.installing', { url: escapeHtml(url) }),
      {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
      }
    );

    try {
      const state = await browserManager.setCustomCookies(
        ctx.from.id,
        url,
        cookieData
      );
      await ctx.reply(
        t(lang, 'cookie.success', { url: escapeHtml(state.currentUrl) }),
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await ctx.reply(
        t(lang, 'cookie.error', { error: escapeHtml(msg) }),
        {
          link_preview_options: { is_disabled: true },
        }
      );
    }
  });

  bot.command('open', async (ctx) => {
    if (!ctx.from) return;
    const lang = await langFor(ctx);
    const url = ctx.match?.trim();
    if (!url) {
      await ctx.reply(
        `${escapeHtml(t(lang, 'open.usageLead'))}\n/open URL`,
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        }
      );
      return;
    }

    await ctx.reply(
      t(lang, 'open.opening', { url: escapeHtml(url) }),
      {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
      }
    );

    try {
      const state = await browserManager.openUrl(ctx.from.id, url, {
        username: ctx.from.username,
        watchInBackground: true,
      });
      await ctx.reply(
        t(lang, 'open.success', { url: escapeHtml(state.currentUrl) }),
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await ctx.reply(
        t(lang, 'open.error', { error: escapeHtml(msg) }),
        {
          link_preview_options: { is_disabled: true },
        }
      );
    }
  });

  bot.command('status', async (ctx) => {
    if (!ctx.from) return;
    const lang = await langFor(ctx);
    const live = browserManager.getState(ctx.from.id);
    const dbDoc = await getWatchSession(ctx.from.id);

    const formattedHeartbeat = dbDoc?.lastHeartbeatAt
      ? escapeHtml(
          dbDoc.lastHeartbeatAt.toLocaleString('en-GB', {
            timeZone: 'Asia/Jakarta',
          })
        ) + ' WIB'
      : null;

    const statusText = [
      `<b>${escapeHtml(t(lang, 'statusCommand.title'))}</b>`,
      `${escapeHtml(t(lang, 'statusCommand.statusLabel'))} <b>${escapeHtml(t(lang, 'status.' + live.status))}</b>`,
      `${escapeHtml(t(lang, 'statusCommand.urlLabel'))} <code>${escapeHtml(live.currentUrl)}</code>`,
      live.channelName
        ? `${escapeHtml(t(lang, 'statusCommand.channelLabel'))} <b>${escapeHtml(live.channelName)}</b>`
        : null,
      formattedHeartbeat
        ? `${escapeHtml(t(lang, 'statusCommand.heartbeatLabel'))} ${formattedHeartbeat}`
        : null,
    ]
      .filter(Boolean)
      .join('\n');

    const keyboard = new InlineKeyboard()
      .webApp(t(lang, 'statusCommand.openMiniApp'), webAppUrl)
      .text(t(lang, 'common.language'), 'lang_menu');

    await ctx.reply(statusText, {
      parse_mode: 'HTML',
      reply_markup: keyboard,
      link_preview_options: { is_disabled: true },
    });
  });

  bot.command(['usage', 'stats'], async (ctx) => {
    if (!ctx.from) return;
    const lang = await langFor(ctx);
    const stats = await getSystemStats(browserManager.getActiveSessionCount());
    const msg = [
      `<b>${escapeHtml(t(lang, 'usage.title'))}</b>`,
      `${escapeHtml(t(lang, 'usage.cpu'))} <b>${stats.cpuUsagePercent}%</b> (${stats.cpuCores} core, load 1m: ${stats.loadAvg1m})`,
      `${escapeHtml(t(lang, 'usage.ramUsed'))} <b>${stats.memUsedMB} MB / ${stats.memTotalMB} MB</b> (${stats.memUsagePercent}%)`,
      `${escapeHtml(t(lang, 'usage.ramFree'))} <b>${stats.memFreeMB} MB</b>`,
      `${escapeHtml(t(lang, 'usage.storageUsed'))} <b>${stats.diskUsedGB} GB / ${stats.diskTotalGB} GB</b> (${stats.diskUsagePercent}%)`,
      `${escapeHtml(t(lang, 'usage.storageFree'))} <b>${stats.diskFreeGB} GB</b>`,
      `${escapeHtml(t(lang, 'usage.process'))} <b>${stats.processRssMB} MB</b>`,
      `${escapeHtml(t(lang, 'usage.browserSessions'))} <b>${stats.activeBrowserSessions}</b>`,
      `${escapeHtml(t(lang, 'usage.uptime'))} <b>${formatUptime(stats.uptimeSeconds)}</b>`,
    ].join('\n');

    await ctx.reply(msg, {
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
    });
  });

  bot.command('stop', async (ctx) => {
    if (!ctx.from) return;
    const lang = await langFor(ctx);
    const state = await browserManager.stopWatching(ctx.from.id);
    const reason = state.lastError
      ? t(lang, 'stop.reason', { reason: escapeHtml(state.lastError) })
      : '';
    await ctx.reply(
      t(lang, 'stop.success') + reason,
      {
        link_preview_options: { is_disabled: true },
      }
    );
  });

  bot.command('logout', async (ctx) => {
    if (!ctx.from) return;
    const lang = await langFor(ctx);
    const result = await browserManager.logoutAndPurge(ctx.from.id, true);
    await ctx.reply(
      [
        `<b>${escapeHtml(t(lang, 'logout.success'))}</b>`,
        `• ${escapeHtml(t(lang, 'logout.browserClosed'))}`,
        `• ${escapeHtml(t(lang, 'logout.mongodbDeleted', {
          sessions: result.deletedSessions,
          bookmarks: result.deletedBookmarks,
        }))}`,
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