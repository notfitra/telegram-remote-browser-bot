import { Bot, InlineKeyboard, type Context } from 'grammy';
import type { PlanDoc } from './types';
import { addBlacklistCached, isBlacklistedCached } from './blacklistCache';
import { getAccessState } from './accessControl';
import { BrowserManager } from './browserManager';
import {
  getPlan,
  getWatchSession,
  grantSubscription,
  getUserLanguage,
  listPlans,
  setUserLanguage,
  upsertPaymentEvent,
  updatePaymentStatus,
} from './db';
import { getSystemStats } from './systemStats';
import { t, type Lang } from './i18n';
import { LANG_OPTIONS } from './i18n/languages';
import { escapeHtml } from './html';
import { BOT_MESSAGE_OPTIONS } from './telegramOptions';

import {
  languageMenuText,
  langChangedText,
  startText,
  statusText,
  usagePromptText,
  usageText,
} from './messages';
const STATUS_TEXT_OPTIONS = {
  parse_mode: 'HTML' as const,
  link_preview_options: { is_disabled: true },
} as const;

function statusKeyboard(lang: Lang, miniAppUrl: string) {
  const url = `${miniAppUrl.replace(/\/$/, '')}?startapp=browser`;
  return new InlineKeyboard()
    .url(t(lang, 'statusCommand.openBrowser'), url)
    .row()
    .text(t(lang, 'common.refresh'), 'status_refresh')
    .text(t(lang, 'common.back'), 'start');
}

function usageKeyboard(lang: Lang) {
  return new InlineKeyboard().text(t(lang, 'usage.show'), 'usage_show');
}

function usageBackKeyboard(lang: Lang, target = 'usage_prompt') {
  return new InlineKeyboard().text(t(lang, 'common.back'), target);
}

function startKeyboard(
  lang: Lang,
  miniAppUrl: string,
  sourceCodeUrl?: string
) {
  const keyboard = new InlineKeyboard()
    .url(t(lang, 'statusCommand.openMiniApp'), miniAppUrl)
    .row()
    .text(t(lang, 'statusCommand.title'), 'status')
    .row()
    .text(t(lang, 'usage.show'), 'usage_start')
    .row()
    .text(t(lang, 'lang.title'), 'lang_menu');
  if (sourceCodeUrl) {
    keyboard.row().url(t(lang, 'start.sourceCode'), sourceCodeUrl);
  }
  return keyboard;
}

function languageKeyboard(lang: Lang) {
  const keyboard = new InlineKeyboard();
  for (let i = 0; i < LANG_OPTIONS.length; i += 2) {
    keyboard.row(
      ...LANG_OPTIONS.slice(i, i + 2).map((option) =>
        InlineKeyboard.text(`${option.flag} ${option.label}`, option.callback)
      )
    );
  }
  keyboard.text(t(lang, 'common.back'), 'start');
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

interface InvoicePayload {
  v: number;
  planId: string;
  priceStars: number;
  durationDays: number;
  telegramId: number;
}

function parseInvoicePayload(payload: string): InvoicePayload | null {
  try {
    const data = JSON.parse(payload) as Partial<InvoicePayload>;
    if (
      data.v !== 1 ||
      typeof data.planId !== 'string' ||
      !data.planId ||
      !Number.isInteger(data.priceStars) ||
      !Number.isInteger(data.durationDays) ||
      !Number.isInteger(data.telegramId)
    ) {
      return null;
    }
    return data as InvoicePayload;
  } catch {
    return null;
  }
}

const FLOOD_WINDOW_MS = 10_000;
const MESSAGE_FLOOD_MAX = 8;
const CALLBACK_FLOOD_MAX = 30;

const messageFlood = new Map<number, number[]>();
const callbackFlood = new Map<number, number[]>();

function pruneFloodMap(map: Map<number, number[]>, now: number): void {
  for (const [userId, stamps] of map) {
    const alive = stamps.filter((time) => time > now - FLOOD_WINDOW_MS);
    if (alive.length === 0) map.delete(userId);
    else map.set(userId, alive);
  }
}

function isFlooded(
  map: Map<number, number[]>,
  telegramId: number,
  max: number,
  now: number
): boolean {
  pruneFloodMap(map, now);
  const stamps = (map.get(telegramId) ?? []).filter(
    (time) => time > now - FLOOD_WINDOW_MS
  );
  stamps.push(now);
  map.set(telegramId, stamps);
  return stamps.length > max;
}

setInterval(() => {
  const now = Date.now();
  pruneFloodMap(messageFlood, now);
  pruneFloodMap(callbackFlood, now);
}, 60_000).unref();

type ReplyExtra = Parameters<Context['reply']>[1];

const updateStartedAt = new WeakMap<Context, number>();
const handlerStartedAt = new WeakMap<Context, number>();

function formatDuration(ms: number): string {
  const safeMs = Math.max(0, ms);
  return `${(safeMs / 1000).toFixed(3)} s (${Math.round(safeMs)} ms)`;
}

function withTiming(ctx: Context, text: string): string {
  const started = updateStartedAt.get(ctx);
  if (started === undefined) return text;
  const handlerStarted = handlerStartedAt.get(ctx) ?? started;
  const now = performance.now();
  return `${text}\n\n⏳ ${formatDuration(now - handlerStarted)} | ⏱ ${formatDuration(now - started)}`;
}

function miniAppDeepLink(miniAppUrl: string, param: string): string {
  const base = miniAppUrl.replace(/\/$/, '');
  return `${base}${base.includes('?') ? '&' : '?'}startapp=${param}`;
}

async function sendInvoiceForPlan(ctx: Context, plan: PlanDoc): Promise<void> {
  if (!plan._id) throw new Error('Plan missing id');
  const payload = JSON.stringify({
    v: 1,
    planId: plan._id,
    priceStars: plan.priceStars,
    durationDays: plan.durationDays,
    telegramId: ctx.from!.id,
  });
  if (Buffer.byteLength(payload) > 128) {
    throw new Error('Invoice payload too large');
  }

  const title = plan.name.slice(0, 32);
  const description = [
    `${plan.durationDays} hari • ${plan.priceStars} Stars`,
    plan.description ? plan.description.slice(0, 200) : '',
  ]
    .filter(Boolean)
    .join(' ');

  await ctx.replyWithInvoice(
    title,
    description.slice(0, 255),
    payload,
    'XTR',
    [{ label: plan.name.slice(0, 128), amount: plan.priceStars }],
    { protect_content: true }
  );
}

async function sendPendingStart(ctx: Context, miniAppUrl: string): Promise<void> {
  if (!ctx.from) return;
  const lang = await langFor(ctx);
  const plans = (await listPlans(false)).filter((plan) => plan._id);
  if (plans.length === 0) {
    await ctx.reply(t(lang, 'plans.none'), BOT_MESSAGE_OPTIONS);
    return;
  }

  if (plans.length === 1) {
    try {
      await sendInvoiceForPlan(ctx, plans[0]);
      return;
    } catch (err) {
      console.error('[Plans] Gagal kirim invoice langsung:', err);
    }
  }

  const keyboard = new InlineKeyboard();
  for (const plan of plans.slice(0, 20)) {
    keyboard.text(plan.name.slice(0, 30), `buy_plan:${plan._id}`).row();
  }
  await ctx.reply(
    `${t(lang, 'plans.notSubscribed')}\n${t(lang, 'plans.notSubscribedDesc')}`,
    { ...BOT_MESSAGE_OPTIONS, reply_markup: keyboard }
  );
}

async function replyProtected(
  ctx: Context,
  text: string,
  extra?: ReplyExtra
) {
  return ctx.reply(withTiming(ctx, text), { ...extra, ...BOT_MESSAGE_OPTIONS });
}

export function createBot(
  token: string,
  webAppUrl: string,
  miniAppUrl: string,
  sourceCodeUrl: string | undefined,
  browserManager: BrowserManager
): Bot {
  const bot = new Bot(token);

  bot.use(async (ctx, next) => {
    updateStartedAt.set(ctx, performance.now());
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

    if (!ctx.from) return;

    if (ctx.from && !ctx.from.is_bot && (await isBlacklistedCached(ctx.from.id))) {
      return;
    }

    let access: Awaited<ReturnType<typeof getAccessState>>;
    try {
      access = await getAccessState(ctx.from.id);
    } catch (err) {
      console.error('[Access] Gagal membaca role user:', err);
      return;
    }

    // Owner/sudo/whitelist/subscriber punya akses penuh.
    if (
      access === 'owner' ||
      access === 'sudo' ||
      access === 'whitelist' ||
      access === 'subscriber'
    ) {
      handlerStartedAt.set(ctx, performance.now());

      if (ctx.message && ctx.message.from && !ctx.message.from.is_bot) {
        if (await isBlacklistedCached(ctx.from.id)) return;

        const msg = ctx.message as unknown as {
          chat?: { type?: string };
          forward_origin?: unknown;
          forward_from?: unknown;
          forward_from_chat?: unknown;
          forward_sender_name?: unknown;
          forward_date?: unknown;
          via_bot?: { username?: string; id?: number } | undefined;
        };

        const isForward = Boolean(
          msg.forward_origin ||
            msg.forward_from ||
            msg.forward_from_chat ||
            msg.forward_sender_name ||
            msg.forward_date
        );

        if (msg.chat?.type === 'private' && (isForward || msg.via_bot)) {
          const reason = msg.via_bot
            ? `Via Bot (@${msg.via_bot.username || msg.via_bot.id})`
            : 'Forward';
          await blacklistUser(ctx.from.id, reason);
          return;
        }
      }

      if (ctx.callbackQuery && (await isBlacklistedCached(ctx.from.id))) {
        return;
      }

      const now = Date.now();

      if (ctx.callbackQuery) {
        if (isFlooded(callbackFlood, ctx.from.id, CALLBACK_FLOOD_MAX, now)) {
          await blacklistUser(
            ctx.from.id,
            `Flood: ${CALLBACK_FLOOD_MAX} callback / 10 detik — callback dibuang`
          );
          await ctx.answerCallbackQuery().catch(() => {});
          return;
        }
      } else if (ctx.message) {
        if (isFlooded(messageFlood, ctx.from.id, MESSAGE_FLOOD_MAX, now)) {
          await blacklistUser(
            ctx.from.id,
            `Flood: ${MESSAGE_FLOOD_MAX} pesan / 10 detik — pesan dibuang`
          );
          return;
        }
      }

      await next();
      return;
    }

    // Pending: hanya /start memberi pesan coming soon / link bayar;
    // command lain sengaja diam agar tidak spam.
    if (ctx.message?.text && /^\/start(@\w+)?(\s|$)/.test(ctx.message.text)) {
      await sendPendingStart(ctx, miniAppUrl);
    }
    return;
  });

  bot.command('start', async (ctx) => {
    if (!ctx.from) return;
    const lang = await langFor(ctx);
    try {
      await ctx.reply(withTiming(ctx, startText(lang, sourceCodeUrl)), {
        ...BOT_MESSAGE_OPTIONS,
        reply_markup: startKeyboard(lang, miniAppUrl, sourceCodeUrl),
      });
    } catch (err) {
      console.error('[start] failed:', err);
    }
  });

  bot.callbackQuery('lang_menu', async (ctx) => {
    if (!ctx.from) return;
    const lang = await langFor(ctx);
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(languageMenuText(lang), {
      reply_markup: languageKeyboard(lang),
    });
  });

  bot.callbackQuery('start', async (ctx) => {
    if (!ctx.from) return;
    const lang = await langFor(ctx);
    await ctx.answerCallbackQuery();
    try {
      await ctx.editMessageText(startText(lang, sourceCodeUrl), {
        reply_markup: startKeyboard(lang, miniAppUrl, sourceCodeUrl),
      });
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
        await ctx.editMessageText(langChangedText(lang, option), {
          reply_markup: new InlineKeyboard().text(t(lang, 'common.back'), 'start'),
        });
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

    await ctx.reply(withTiming(ctx, statusText({ lang, state: live, session: dbDoc })), {
      ...BOT_MESSAGE_OPTIONS,
      ...STATUS_TEXT_OPTIONS,
      reply_markup: statusKeyboard(lang, miniAppUrl),
    });
  });

  bot.callbackQuery('status', async (ctx) => {
    if (!ctx.from) return;
    await ctx.answerCallbackQuery();
    try {
      const lang = await langFor(ctx);
      const live = browserManager.getState(ctx.from.id);
      const dbDoc = await getWatchSession(ctx.from.id);
      await ctx.editMessageText(statusText({ lang, state: live, session: dbDoc }), {
        ...STATUS_TEXT_OPTIONS,
        reply_markup: statusKeyboard(lang, miniAppUrl),
      });
    } catch (err) {
      console.error('[status] failed:', err);
    }
  });

  bot.callbackQuery('status_refresh', async (ctx) => {
    if (!ctx.from) return;
    await ctx.answerCallbackQuery();
    try {
      const lang = await langFor(ctx);
      const live = browserManager.getState(ctx.from.id);
      const dbDoc = await getWatchSession(ctx.from.id);
      await ctx.editMessageText(statusText({ lang, state: live, session: dbDoc }), {
        ...STATUS_TEXT_OPTIONS,
        reply_markup: statusKeyboard(lang, miniAppUrl),
      });
    } catch (err) {
      console.error('[status_refresh] failed:', err);
    }
  });

  bot.command(['usage', 'stats'], async (ctx) => {
    if (!ctx.from) return;
    const lang = await langFor(ctx);
    await ctx.reply(withTiming(ctx, usagePromptText(lang)), {
      ...BOT_MESSAGE_OPTIONS,
      reply_markup: usageKeyboard(lang),
    });
  });

  bot.callbackQuery('usage_show', async (ctx) => {
    if (!ctx.from) return;
    await ctx.answerCallbackQuery();
    try {
      const lang = await langFor(ctx);
      const stats = await getSystemStats(browserManager.getActiveSessionCount());
      await ctx.editMessageText(usageText(lang, stats), {
        reply_markup: usageBackKeyboard(lang),
      });
    } catch (err) {
      console.error('[usage_show] failed:', err);
      await ctx.answerCallbackQuery({
        text: 'Gagal mengambil usage',
        show_alert: true,
      });
    }
  });

  bot.callbackQuery('usage_start', async (ctx) => {
    if (!ctx.from) return;
    await ctx.answerCallbackQuery();
    try {
      const lang = await langFor(ctx);
      const stats = await getSystemStats(browserManager.getActiveSessionCount());
      await ctx.editMessageText(usageText(lang, stats), {
        reply_markup: usageBackKeyboard(lang, 'start'),
      });
    } catch (err) {
      console.error('[usage_start] failed:', err);
      await ctx.answerCallbackQuery({
        text: 'Gagal mengambil usage',
        show_alert: true,
      });
    }
  });

  bot.callbackQuery('usage_prompt', async (ctx) => {
    if (!ctx.from) return;
    await ctx.answerCallbackQuery();
    try {
      const lang = await langFor(ctx);
      await ctx.editMessageText(usagePromptText(lang), {
        reply_markup: usageKeyboard(lang),
      });
    } catch (err) {
      console.error('[usage_prompt] failed:', err);
    }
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

  bot.callbackQuery(/^buy_plan:(.+)$/, async (ctx) => {
    const planId = ctx.match[1];
    const plan = await getPlan(planId);
    if (!plan || !plan.active || !plan._id) {
      await ctx.answerCallbackQuery('Plan tidak tersedia');
      return;
    }

    const access = await getAccessState(ctx.from.id);
    if (access !== 'pending') {
      await ctx.answerCallbackQuery('Kamu sudah berlangganan');
      return;
    }

    await ctx.answerCallbackQuery();
    try {
      await sendInvoiceForPlan(ctx, plan);
    } catch (err) {
      console.error('[Plans] Gagal kirim invoice:', err);
      await ctx.reply(t(await langFor(ctx), 'plans.none'), BOT_MESSAGE_OPTIONS);
    }
  });

  bot.on('pre_checkout_query', async (ctx) => {
    const query = ctx.preCheckoutQuery;
    try {
      const payload = parseInvoicePayload(query.invoice_payload);
      const plan = payload ? await getPlan(payload.planId) : null;
      const valid =
        payload &&
        payload.telegramId === query.from.id &&
        plan &&
        plan.active &&
        plan.priceStars === payload.priceStars &&
        plan.durationDays === payload.durationDays;

      if (!valid) {
        const reason = !payload
          ? 'Invalid invoice payload'
          : !plan
            ? 'Plan not found'
            : !plan.active
              ? 'Plan inactive'
              : 'Plan/price/duration mismatch';
        await upsertPaymentEvent({
          telegramId: query.from.id,
          status: 'failed',
          provider: 'telegram_stars',
          invoicePayload: query.invoice_payload,
          planId: payload?.planId ?? null,
          planName: plan?.name ?? null,
          priceStars: payload?.priceStars ?? null,
          currency: 'XTR',
          durationDays: payload?.durationDays ?? null,
          preCheckoutQueryId: query.id,
          failureReason: reason,
        });
        await ctx.answerPreCheckoutQuery(false);
        return;
      }

      const pending = await upsertPaymentEvent({
        telegramId: query.from.id,
        status: 'pending',
        provider: 'telegram_stars',
        invoicePayload: query.invoice_payload,
        planId: payload.planId,
        planName: plan.name,
        priceStars: payload.priceStars,
        currency: 'XTR',
        durationDays: payload.durationDays,
        preCheckoutQueryId: query.id,
      });
      await ctx.answerPreCheckoutQuery(true);
      if (pending._id) {
        await updatePaymentStatus(pending._id, 'approved', null, null);
      }
    } catch (err) {
      console.error('[Payment] Failed pre-checkout check:', err);
      await ctx.answerPreCheckoutQuery(false).catch(() => {});
    }
  });

  bot.on('message', async (ctx) => {
    const payment = ctx.message?.successful_payment;
    if (!payment) return;

    try {
      if (payment.currency !== 'XTR') return;

      const invalid = async (reason: string, payload: ReturnType<typeof parseInvoicePayload>) => {
        console.error('[Payment] successful_payment invalid:', reason);
        if (ctx.from) {
          await upsertPaymentEvent({
            telegramId: ctx.from.id,
            status: 'failed',
            provider: 'telegram_stars',
            chargeId: payment.telegram_payment_charge_id || null,
            invoicePayload: payment.invoice_payload,
            planId: payload?.planId ?? null,
            planName: null,
            priceStars: payment.total_amount,
            currency: payment.currency,
            durationDays: payload?.durationDays ?? null,
            failureReason: reason,
          }).catch((err) => console.error('[Payment] Failed to save failed payment:', err));
        }
      };

      if (!payment.telegram_payment_charge_id) {
        await invalid('Missing telegram_payment_charge_id', null);
        return;
      }

      const payload = parseInvoicePayload(payment.invoice_payload);
      if (!payload || !ctx.from || payload.telegramId !== ctx.from.id) {
        await invalid(
          !payload ? 'Invalid invoice payload' : 'User mismatch',
          payload
        );
        return;
      }
      if (payment.total_amount !== payload.priceStars) {
        await invalid('Amount mismatch', payload);
        return;
      }

      const lang = await getUserLanguage(ctx.from.id);
      const plan = await getPlan(payload.planId);
      const paymentEvent = await upsertPaymentEvent({
        telegramId: ctx.from.id,
        status: 'successful',
        provider: 'telegram_stars',
        chargeId: payment.telegram_payment_charge_id,
        invoicePayload: payment.invoice_payload,
        planId: payload.planId,
        planName: plan?.name ?? 'Plan',
        priceStars: payment.total_amount,
        currency: payment.currency,
        durationDays: payload.durationDays,
      });

      try {
        const subscription = await grantSubscription({
          telegramId: ctx.from.id,
          planId: payload.planId,
          planName: plan?.name ?? 'Plan',
          priceStars: payload.priceStars,
          durationDays: payload.durationDays,
          paymentChargeId: payment.telegram_payment_charge_id,
        });
        if (paymentEvent._id) {
          await updatePaymentStatus(
            paymentEvent._id,
            'successful',
            null,
            subscription._id
          );
        }

        await ctx.reply(
          withTiming(
            ctx,
            t(lang, 'plans.paymentReceived', {
              plan: plan?.name ?? 'Plan',
              days: payload.durationDays,
              date: subscription.expiresAt.toISOString(),
            })
          ),
          { link_preview_options: { is_disabled: true } }
        );
      } catch (err) {
        if (paymentEvent._id) {
          await updatePaymentStatus(
            paymentEvent._id,
            'error',
            err instanceof Error ? err.message : 'Failed to grant subscription',
            null
          );
        }
        throw err;
      }
    } catch (err) {
      console.error('[Payment] Failed grant access:', err);
    }
  });

  bot.catch((err) => {
    console.error('[grammY Error]', err);
  });

  return bot;
}