import { Bot, type Context } from 'grammy';
import { addBlacklistCached, isBlacklistedCached } from './blacklistCache';
import { BrowserManager } from './browserManager';
import {
  getWatchSession,
  getUserLanguage,
  setUserLanguage,
} from './db';
import { getSystemStats } from './systemStats';
import { t, type Lang } from './i18n';
import { LANG_OPTIONS } from './i18n/languages';
import { escapeHtml } from './html';
import { BOT_MESSAGE_OPTIONS } from './telegramOptions';
import {
  languageMenuRich,
  langChangedRich,
  richDemoHtml,
  startRichHtml,
  statusRichHtml,
  usageRichHtml,
  type RichStatusInput,
} from './rich';

async function langFor(ctx: Context): Promise<Lang> {
  if (!ctx.from) return 'en';
  try {
    return await getUserLanguage(ctx.from.id, ctx.from.language_code);
  } catch (err) {
    console.error('[i18n] getUserLanguage failed:', err);
    return 'en';
  }
}

async function blacklistUser(
  telegramId: number,
  note: string
): Promise<void> {
  try {
    await addBlacklistCached(telegramId, 'user', note);
  } catch (err) {
    console.error('[Blacklist] Gagal menambahkan user:', err);
  }
}

type ReplyExtra = Parameters<Context['reply']>[1];

async function replyProtected(
  ctx: Context,
  text: string,
  extra?: ReplyExtra
) {
  return ctx.reply(text, { ...extra, ...BOT_MESSAGE_OPTIONS });
}

export function createBot(
  token: string,
  webAppUrl: string,
  browserManager: BrowserManager,
  allowedIds: number[]
): Bot {
  const bot = new Bot(token);

  bot.use(async (ctx, next) => {
    if (ctx.myChatMember) {
      const chat = ctx.myChatMember.chat;
      if (chat.type === 'private' && chat.id > 0) {
        if (ctx.myChatMember.new_chat_member.status === 'kicked') {
          await blacklistUser(
            chat.id,
            'Bot diblokir oleh user (my_chat_member)'
          );
        }
      }
      return;
    }

    if (ctx.message && ctx.message.from) {
      const msg = ctx.message as unknown as {
        from?: { id: number; is_bot?: boolean; username?: string };
        chat?: { type?: string; id?: number };
        forward_origin?: unknown;
        forward_from?: unknown;
        forward_from_chat?: unknown;
        forward_sender_name?: unknown;
        forward_date?: unknown;
        via_bot?: { username?: string; id?: number } | undefined;
      };

      if (msg.from && !msg.from.is_bot && msg.chat?.type === 'private') {
        if (await isBlacklistedCached(msg.from.id)) return;

        const isForward = Boolean(
          msg.forward_origin ||
            msg.forward_from ||
            msg.forward_from_chat ||
            msg.forward_sender_name ||
            msg.forward_date
        );
        if (isForward || msg.via_bot) {
          const reason = msg.via_bot
            ? `Via Bot (@${msg.via_bot.username || msg.via_bot.id})`
            : 'Forward';
          await blacklistUser(msg.from.id, reason);
        }
      }
    }

    if (ctx.callbackQuery && ctx.from && (await isBlacklistedCached(ctx.from.id))) {
      return;
    }

    if (!ctx.from || !allowedIds.includes(ctx.from.id)) {
      return;
    }
    await next();
  });

  bot.command('start', async (ctx) => {
    if (!ctx.from) return;
    const lang = await langFor(ctx);

    await ctx.replyWithRichMessage(
      { html: startRichHtml(lang, webAppUrl) },
      BOT_MESSAGE_OPTIONS
    );
  });

  bot.callbackQuery('lang_menu', async (ctx) => {
    if (!ctx.from) return;
    const lang = await langFor(ctx);
    await ctx.answerCallbackQuery();
    await ctx.editMessageText({ html: languageMenuRich(lang) });
  });

  bot.callbackQuery('start', async (ctx) => {
    if (!ctx.from) return;
    const lang = await langFor(ctx);
    await ctx.answerCallbackQuery();
    try {
      await ctx.editMessageText({ html: startRichHtml(lang, webAppUrl) });
    } catch (err) {
      console.error('[start] failed:', err);
    }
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
        await ctx.answerCallbackQuery();
        await ctx.editMessageText({ html: langChangedRich(lang, option) });
      } catch (err) {
        console.error(`${option.callback} failed:`, err);
        try {
          await ctx.answerCallbackQuery(t('en', 'errors.dbError'));
        } catch {
          // Callback query already answered or expired.
        }
      }
    });
  }

  bot.command('watch', async (ctx) => {
    if (!ctx.from) return;
    const lang = await langFor(ctx);
    const channel = ctx.match?.trim();
    if (!channel) {
      await replyProtected(ctx,
        `${escapeHtml(t(lang, 'watch.usageLead'))}\n/watch CHANNEL`,
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        }
      );
      return;
    }

    const safeChannel = escapeHtml(channel);
    await replyProtected(ctx,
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
      await replyProtected(ctx,
        t(lang, 'watch.success', { target: safeTarget }),
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await replyProtected(ctx,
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
      await replyProtected(ctx,
        `${escapeHtml(t(lang, 'token.usageLead'))}\n/token AUTH_TOKEN`,
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        }
      );
      return;
    }

    await replyProtected(ctx, t(lang, 'token.installing'), {
      link_preview_options: { is_disabled: true },
    });
    try {
      await browserManager.setTwitchAuthToken(ctx.from.id, token);
      await replyProtected(ctx, t(lang, 'token.success'), {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await replyProtected(ctx, t(lang, 'token.error', { error: escapeHtml(msg) }), {
        link_preview_options: { is_disabled: true },
      });
    }
  });

  bot.command('cookie', async (ctx) => {
    if (!ctx.from) return;
    const lang = await langFor(ctx);
    const match = ctx.match?.trim();
    if (!match) {
      await replyProtected(ctx,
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
      await replyProtected(ctx,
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

    await replyProtected(ctx,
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
      await replyProtected(ctx,
        t(lang, 'cookie.success', { url: escapeHtml(state.currentUrl) }),
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await replyProtected(ctx,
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
      await replyProtected(ctx,
        `${escapeHtml(t(lang, 'open.usageLead'))}\n/open URL`,
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        }
      );
      return;
    }

    await replyProtected(ctx,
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
      await replyProtected(ctx,
        t(lang, 'open.success', { url: escapeHtml(state.currentUrl) }),
        {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await replyProtected(ctx,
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

    const input: RichStatusInput = {
      lang,
      state: live,
      session: dbDoc,
      webAppUrl,
    };

    await ctx.replyWithRichMessage(
      { html: statusRichHtml(input) },
      BOT_MESSAGE_OPTIONS
    );
  });

  bot.callbackQuery('status_refresh', async (ctx) => {
    if (!ctx.from) return;
    await ctx.answerCallbackQuery();
    try {
      const lang = await langFor(ctx);
      const live = browserManager.getState(ctx.from.id);
      const dbDoc = await getWatchSession(ctx.from.id);
      await ctx.editMessageText({
        html: statusRichHtml({
          lang,
          state: live,
          session: dbDoc,
          webAppUrl,
        }),
      });
    } catch (err) {
      console.error('[status_refresh] failed:', err);
    }
  });

  bot.command('rich', async (ctx) => {
    if (!ctx.from) return;
    const lang = await langFor(ctx);
    await ctx.replyWithRichMessage(
      { html: richDemoHtml(lang, webAppUrl) },
      BOT_MESSAGE_OPTIONS
    );
  });

  bot.command(['usage', 'stats'], async (ctx) => {
    if (!ctx.from) return;
    const lang = await langFor(ctx);
    const stats = await getSystemStats(browserManager.getActiveSessionCount());
    await ctx.replyWithRichMessage(
      { html: usageRichHtml(lang, stats) },
      BOT_MESSAGE_OPTIONS
    );
  });

  bot.command('stop', async (ctx) => {
    if (!ctx.from) return;
    const lang = await langFor(ctx);
    const state = await browserManager.stopWatching(ctx.from.id);
    const reason = state.lastError
      ? t(lang, 'stop.reason', { reason: escapeHtml(state.lastError) })
      : '';
    await replyProtected(ctx,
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
    await replyProtected(ctx,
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