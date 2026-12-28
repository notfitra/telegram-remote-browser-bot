import crypto from 'node:crypto';
import path from 'node:path';
import express, { NextFunction, Request, Response } from 'express';
import { Bot, webhookCallback } from 'grammy';
import { BrowserManager } from './browserManager';
import { DisplayManager } from './displayManager';
import {
  deleteBookmark,
  getWatchSession,
  getActiveSubscription,
  getPlan,
  listWhitelistUsers,
  listBlacklist,
  listBookmarks,
  listPlans,
  listPayments,
  listRefunds,
  getPaymentByChargeId,
  listSuccessfulPayments,
  getRefundByChargeId,
  createRefund,
  markRefundSucceeded,
  markRefundFailed,
  markPaymentRefunded,
  setUserLanguage,
  updatePlan,
  createPlan,
  deletePlan,
} from './db';
import { getUserLanguage } from './db';
import { getSystemStats } from './systemStats';
import { dictionary } from './i18n';
import { LANG_OPTIONS } from './i18n/languages';
import type { Lang } from './i18n/types';

import { addWhitelist, getAccessState, isFullAccess, removeWhitelist } from './accessControl';
import {
  addBlacklistCached,
  isBlacklistedCached,
  removeBlacklistCached,
} from './blacklistCache';

interface TelegramUser {
  id: number;
  username?: string;
  first_name?: string;
  language_code?: string;
  role?: 'owner' | 'sudo' | 'whitelist' | 'pending';
}

interface AuthenticatedRequest extends Request {
  tgUser?: TelegramUser;
}

function verifyTelegramInitData(initData: string, botToken: string): TelegramUser | null {
  try {
    const params = new URLSearchParams(initData);
    const hash = params.get('hash');
    if (!hash) return null;

    // 1. Validasi auth_date (maksimal 24 jam / 86400 detik) untuk mencegah replay attack
    const authDateStr = params.get('auth_date');
    if (!authDateStr) return null;
    const authDate = Number(authDateStr);
    if (!Number.isFinite(authDate)) return null;
    const now = Math.floor(Date.now() / 1000);
    // Tolak jika lebih lama dari 24 jam atau jika tanggal berada di masa depan (> 60 detik clock skew)
    if (now - authDate > 86400 || authDate > now + 60) {
      return null;
    }

    params.delete('hash');
    const dataCheckString = Array.from(params.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');

    const secretKey = crypto
      .createHmac('sha256', 'WebAppData')
      .update(botToken)
      .digest();

    const calculatedHash = crypto
      .createHmac('sha256', secretKey)
      .update(dataCheckString)
      .digest('hex');

    // 2. Gunakan crypto.timingSafeEqual untuk mencegah timing attack
    const calculatedBuf = Buffer.from(calculatedHash, 'utf8');
    const receivedBuf = Buffer.from(hash, 'utf8');
    if (
      calculatedBuf.length !== receivedBuf.length ||
      !crypto.timingSafeEqual(calculatedBuf, receivedBuf)
    ) {
      return null;
    }

    const userRaw = params.get('user');
    if (!userRaw) return null;
    return JSON.parse(userRaw) as TelegramUser;
  } catch {
    return null;
  }
}

export function createVncAuthToken(telegramId: number, botToken: string): string {
  const payload = `${telegramId}:${Date.now()}`;
  const sig = crypto.createHmac('sha256', botToken).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

export async function verifyVncAuthToken(
  token: string | undefined,
  botToken: string,
  isFullAccess: (telegramId: number) => Promise<boolean>
): Promise<number | null> {
  if (!token) return null;
  const cleanToken = token.trim();
  const [tokenPayload, sig] = cleanToken.split('.');
  if (!tokenPayload || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', botToken)
    .update(tokenPayload)
    .digest('hex');
  if (sig !== expectedSig) return null;
  const [idStr, timeStr] = tokenPayload.split(':');
  const id = Number(idStr);
  const time = Number(timeStr);
  if (!(await isFullAccess(id))) return null;
  if (Date.now() - time > 86400000) return null; // Berlaku 24 jam
  return id;
}

export async function extractTelegramIdFromRequest(
  req: { url?: string; headers: { cookie?: string; referer?: string } },
  botToken: string,
  isFullAccess: (telegramId: number) => Promise<boolean>
): Promise<number | null> {
  // 1. Coba baca dari query parameter URL (?auth=... atau ?token=...)
  if (req.url) {
    try {
      const match = req.url.match(/[?&](?:auth|token)=([^&#]+)/);
      if (match && match[1]) {
        const decoded = decodeURIComponent(match[1]);
        const id = await verifyVncAuthToken(decoded, botToken, isFullAccess);
        if (id) return id;
      }
    } catch {}
  }

  // 2. Coba baca dari header Referer (untuk sub-resources CSS/JS/images yang dipanggil vnc.html)
  if (req.headers?.referer) {
    try {
      const match = req.headers.referer.match(/[?&](?:auth|token)=([^&#]+)/);
      if (match && match[1]) {
        const decoded = decodeURIComponent(match[1]);
        const id = await verifyVncAuthToken(decoded, botToken, isFullAccess);
        if (id) return id;
      }
    } catch {}
  }

  // 3. Coba baca dari Cookie
  if (req.headers?.cookie) {
    const match = req.headers.cookie.match(/(?:^|;\s*)tg_vnc_auth=([^;]+)/);
    if (match && match[1]) {
      const id = await verifyVncAuthToken(match[1], botToken, isFullAccess);
      if (id) return id;
    }
  }

  return null;
}

export async function verifyVncAuth(
  req: { url?: string; headers: { cookie?: string; referer?: string } },
  botToken: string,
  isFullAccess: (telegramId: number) => Promise<boolean>
): Promise<boolean> {
  return (await extractTelegramIdFromRequest(req, botToken, isFullAccess)) !== null;
}

export async function createServer(
  botToken: string,
  browserManager: BrowserManager,
  displayManager: DisplayManager,
  isFullAccess: (telegramId: number) => Promise<boolean>,
  bot: Bot,
  webhookSecret?: string
) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());

  // Proteksi Keamanan: Batasi framing hanya untuk 'self' dan domain resmi Telegram Web
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Security-Policy',
      "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org;"
    );
    next();
  });

  // Webhook Telegram: dipasang setelah express.json() agar req.body ter-parse dengan benar
  if (webhookSecret) {
    app.use(
      '/api/telegram/webhook',
      webhookCallback(bot, 'express', 'throw', 30_000, webhookSecret)
    );
  } else {
    app.use('/api/telegram/webhook', webhookCallback(bot, 'express', 'throw', 30_000));
  }

  const { createProxyMiddleware } = await import('http-proxy-middleware');

  const vncProxy = createProxyMiddleware({
    target: 'http://127.0.0.1:6080',
    router: async (req) => {
      const tgId = await extractTelegramIdFromRequest(req, botToken, isFullAccess);
      if (tgId) {
        await displayManager.ensureDisplay(tgId);
        const config = displayManager.getUserDisplayConfig(tgId);
        return `http://127.0.0.1:${config.wsPort}`;
      }
      return 'http://127.0.0.1:6080';
    },
    changeOrigin: true,
    pathRewrite: { '^/novnc': '' },
  });

  // Proteksi /novnc: aset statis UI selalu diizinkan, streaming & kontrol dikunci whitelist
  app.use('/novnc', async (req, res, next) => {
    if (req.headers.upgrade === 'websocket') {
      return next();
    }

    const isStaticAsset = /\.(css|js|png|svg|ico|woff2?|map|json)$/i.test(req.path);
    const tgId = await extractTelegramIdFromRequest(req, botToken, isFullAccess);

    if (tgId && (await isBlacklistedCached(tgId))) {
      res.status(403).send('Akses Ditolak: Akun Anda diblokir penggunaan bot.');
      return;
    }

    if (isStaticAsset) {
      if (tgId) {
        displayManager.ensureDisplay(tgId).catch(() => {});
      }
      return next();
    }

    if (!tgId) {
      res.status(403).send('Akses Ditolak: Layar browser hanya dapat diakses oleh whitelist atau subscription aktif.');
      return;
    }
    await displayManager.ensureDisplay(tgId);
    next();
  }, vncProxy);

  const requireTgAuth = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ) => {
    const initData = req.header('x-telegram-init-data') || '';
    const user = verifyTelegramInitData(initData, botToken);

    if (!user) {
      res.status(401).json({ error: 'Sesi Telegram Mini App tidak valid' });
      return;
    }

    if (await isBlacklistedCached(user.id)) {
      res.status(403).json({ error: 'Akun Anda diblokir penggunaan bot.' });
      return;
    }

    let access: Awaited<ReturnType<typeof getAccessState>>;
    try {
      access = await getAccessState(user.id);
    } catch (err) {
      console.error('[Mini App] Gagal cek role:', err);
      res.status(503).json({ error: 'Database belum tersedia' });
      return;
    }

    const role = access === 'owner' || access === 'sudo' ? access : 'whitelist';

    // Cookie VNC hanya untuk whitelist/subscriber, bukan pending.
    if (access !== 'pending') {
      const payload = `${user.id}:${Date.now()}`;
      const sig = crypto.createHmac('sha256', botToken).update(payload).digest('hex');
      res.cookie('tg_vnc_auth', `${payload}.${sig}`, {
        httpOnly: true,
        sameSite: 'lax',
        secure: true,
        maxAge: 86400000,
      });
    }

    req.tgUser = {
      ...user,
      role,
      language_code: req.header('x-telegram-language-code') || undefined,
    };
    next();
  };

  const requireFullAccess = (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ) => {
    if (req.tgUser?.role !== 'owner' && req.tgUser?.role !== 'sudo' && req.tgUser?.role !== 'whitelist') {
      res.status(403).json({ error: 'Akses penuh belum aktif' });
      return;
    }
    next();
  };

  const requireManage = (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ) => {
    if (req.tgUser?.role !== 'owner' && req.tgUser?.role !== 'sudo') {
      res.status(403).json({ error: 'Akses ditolak: hanya owner/sudo' });
      return;
    }
    next();
  };

  app.get('/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  app.get('/api/admin/sessions', requireTgAuth, requireManage, async (_req: AuthenticatedRequest, res) => {
    res.json({ sessions: browserManager.getActiveSessions() });
  });

  app.get('/api/admin/novnc-token', requireTgAuth, requireManage, async (req: AuthenticatedRequest, res) => {
    const telegramId = Number(req.query.telegramId);
    if (!Number.isFinite(telegramId) || telegramId <= 0) {
      res.status(400).json({ error: 'Telegram ID wajib diisi' });
      return;
    }

    if (!(await isFullAccess(telegramId))) {
      res.status(403).json({ error: 'Target belum memiliki akses penuh' });
      return;
    }

    const sessions = browserManager.getActiveSessions();
    if (!sessions.some((session) => session.telegramId === telegramId)) {
      res.status(404).json({ error: 'Sesi browser aktif tidak ditemukan' });
      return;
    }

    res.json({
      telegramId,
      vncToken: createVncAuthToken(telegramId, botToken),
    });
  });

  app.get('/api/system', requireTgAuth, async (_req: AuthenticatedRequest, res) => {
    const system = await getSystemStats(browserManager.getActiveSessionCount());
    res.json({ system });
  });

  app.get('/api/status', requireTgAuth, requireFullAccess, async (req: AuthenticatedRequest, res) => {
    const tgId = req.tgUser!.id;
    await displayManager.ensureDisplay(tgId);
    const live = browserManager.getState(tgId);
    const [dbSession, bookmarks, system] = await Promise.all([
      getWatchSession(tgId),
      listBookmarks(tgId),
      getSystemStats(browserManager.getActiveSessionCount()),
    ]);

    const vncToken = createVncAuthToken(tgId, botToken);

    res.json({
      live,
      dbSession,
      bookmarks,
      system,
      vncToken,
      role: req.tgUser!.role,
      canManage: req.tgUser!.role === 'owner' || req.tgUser!.role === 'sudo',
    });
  });

  app.get('/api/i18n', requireTgAuth, async (req: AuthenticatedRequest, res) => {
    const lang = await getUserLanguage(
      req.tgUser!.id,
      req.tgUser!.language_code ?? null
    );
    res.json({ language: lang, translations: dictionary(lang), fallback: dictionary('en') });
  });

  app.post('/api/language', requireTgAuth, async (req: AuthenticatedRequest, res) => {
    const { language } = req.body as { language?: string };
    if (
      !language ||
      !LANG_OPTIONS.some((option) => option.code === language)
    ) {
      res.status(400).json({ error: 'Invalid language' });
      return;
    }

    const next = language as Lang;
    await setUserLanguage(
      req.tgUser!.id,
      next,
      req.tgUser!.language_code ?? null,
      req.tgUser!.first_name ?? null,
      req.tgUser!.username ?? null
    );
    res.json({ language: next, translations: dictionary(next), fallback: dictionary('en') });
  });

  app.post('/api/navigate', requireTgAuth, requireFullAccess, async (req: AuthenticatedRequest, res) => {
    const { url, watchInBackground, label } = req.body as {
      url?: string;
      watchInBackground?: boolean;
      label?: string;
    };

    if (!url || !url.trim()) {
      res.status(400).json({ error: 'URL wajib diisi' });
      return;
    }

    try {
      const state = await browserManager.openUrl(req.tgUser!.id, url.trim(), {
        username: req.tgUser!.username,
        watchInBackground: Boolean(watchInBackground),
        label,
      });
      res.json({ ok: true, state });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal membuka URL',
      });
    }
  });

  app.post('/api/twitch/watch', requireTgAuth, requireFullAccess, async (req: AuthenticatedRequest, res) => {
    const { channel } = req.body as { channel?: string };
    if (!channel || !channel.trim()) {
      res.status(400).json({ error: 'Nama channel Twitch wajib diisi' });
      return;
    }

    try {
      const state = await browserManager.watchTwitchChannel(
        req.tgUser!.id,
        channel,
        req.tgUser!.username
      );
      res.json({ ok: true, state });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal membuka channel Twitch',
      });
    }
  });

  app.post('/api/twitch/token', requireTgAuth, requireFullAccess, async (req: AuthenticatedRequest, res) => {
    const { token } = req.body as { token?: string };
    if (!token || !token.trim()) {
      res.status(400).json({ error: 'Token login Twitch wajib diisi' });
      return;
    }

    try {
      const state = await browserManager.setTwitchAuthToken(req.tgUser!.id, token.trim());
      res.json({ ok: true, state });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal menyetel auth-token Twitch',
      });
    }
  });

  app.post('/api/cookie', requireTgAuth, requireFullAccess, async (req: AuthenticatedRequest, res) => {
    const { url, cookie } = req.body as { url?: string; cookie?: string };
    if (!url || !url.trim() || !cookie || !cookie.trim()) {
      res.status(400).json({ error: 'URL dan data cookie wajib diisi' });
      return;
    }

    try {
      const state = await browserManager.setCustomCookies(
        req.tgUser!.id,
        url.trim(),
        cookie.trim()
      );
      res.json({ ok: true, state });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal memasang cookie',
      });
    }
  });

  app.post('/api/stop', requireTgAuth, requireFullAccess, async (req: AuthenticatedRequest, res) => {
    try {
      const state = await browserManager.stopWatching(req.tgUser!.id);
      res.json({ ok: true, state });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal menghentikan sesi',
      });
    }
  });

  app.post('/api/logout', requireTgAuth, requireFullAccess, async (req: AuthenticatedRequest, res) => {
    try {
      const { includeBookmarks = true } = (req.body || {}) as {
        includeBookmarks?: boolean;
      };
      const result = await browserManager.logoutAndPurge(
        req.tgUser!.id,
        Boolean(includeBookmarks)
      );
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal melakukan logout',
      });
    }
  });

  app.delete('/api/bookmarks', requireTgAuth, requireFullAccess, async (req: AuthenticatedRequest, res) => {
    const { url } = req.body as { url?: string };
    if (!url) {
      res.status(400).json({ error: 'URL wajib diisi' });
      return;
    }
    await deleteBookmark(req.tgUser!.id, url);
    res.json({ ok: true });
  });

  app.get('/api/blacklist', requireTgAuth, requireManage, async (req, res) => {
    const q = String(req.query.q ?? '').trim();
    const items = await listBlacklist(q);
    res.json({ items, admin: true });
  });

  app.post('/api/blacklist', requireTgAuth, requireManage, async (req, res) => {
    const body = req.body as { telegramId?: number | string; note?: string };
    const telegramId = Number(body.telegramId);
    if (!Number.isFinite(telegramId) || telegramId <= 0) {
      res.status(400).json({ error: 'ID Telegram wajib diisi' });
      return;
    }
    const added = await addBlacklistCached(
      telegramId,
      'user',
      body.note?.trim() || 'Ditambahkan dari Mini App'
    );
    if (!added) {
      res.status(409).json({ error: 'User sudah ada di blacklist' });
      return;
    }
    res.json({ ok: true });
  });

  app.delete('/api/blacklist', requireTgAuth, requireManage, async (req, res) => {
    const body = req.body as { telegramId?: number | string };
    const telegramId = Number(body.telegramId);
    if (!Number.isFinite(telegramId) || telegramId <= 0) {
      res.status(400).json({ error: 'ID Telegram wajib diisi' });
      return;
    }
    const removed = await removeBlacklistCached(telegramId, 'user');
    if (!removed) {
      res.status(404).json({ error: 'User tidak ada di blacklist' });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/whitelist', requireTgAuth, requireManage, async (_req, res) => {
    const users = await listWhitelistUsers();
    const items = await Promise.all(
      users.map(async (user) => ({
        telegramId: user.telegramId,
        createdAt: user.createdAt,
        blacklisted: await isBlacklistedCached(user.telegramId),
      }))
    );
    res.json({ items });
  });

  app.post('/api/whitelist', requireTgAuth, requireManage, async (req, res) => {
    const body = req.body as { telegramId?: number | string };
    const telegramId = Number(body.telegramId);
    if (!Number.isFinite(telegramId) || telegramId <= 0) {
      res.status(400).json({ error: 'ID Telegram wajib diisi' });
      return;
    }
    const added = await addWhitelist(telegramId);
    if (!added) {
      res.status(409).json({ error: 'User sudah ada di whitelist' });
      return;
    }
    res.json({ ok: true, blacklisted: await isBlacklistedCached(telegramId) });
  });

  app.delete('/api/whitelist', requireTgAuth, requireManage, async (req, res) => {
    const body = req.body as { telegramId?: number | string };
    const telegramId = Number(body.telegramId);
    if (!Number.isFinite(telegramId) || telegramId <= 0) {
      res.status(400).json({ error: 'ID Telegram wajib diisi' });
      return;
    }
    const removed = await removeWhitelist(telegramId);
    if (!removed) {
      res.status(404).json({ error: 'User tidak ada di whitelist' });
      return;
    }
    res.json({ ok: true });
  });

  interface PlanInput {
  name: string;
  description: string | null;
  priceStars: number;
  durationDays: number;
  active?: boolean;
}

function readInteger(value: unknown, label: string, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${label} harus angka antara ${min} dan ${max}.`);
  }
  return parsed;
}

function parsePlanInput(
  body: Record<string, unknown>,
  partial = false
): PlanInput {
  const out: Partial<PlanInput> = {};

  if (!partial || body.name !== undefined) {
    const name = String(body.name ?? '').trim();
    if (!name || name.length > 64) {
      throw new Error('Nama plan wajib diisi dan maksimal 64 karakter.');
    }
    out.name = name;
  }

  if (!partial || body.description !== undefined) {
    const description =
      body.description == null ? null : String(body.description).trim();
    if (description && description.length > 500) {
      throw new Error('Deskripsi plan maksimal 500 karakter.');
    }
    out.description = description || null;
  }

  if (!partial || body.priceStars !== undefined) {
    out.priceStars = readInteger(body.priceStars, 'Harga', 1, 1_000_000);
  }

  if (!partial || body.durationDays !== undefined) {
    out.durationDays = readInteger(body.durationDays, 'Durasi', 1, 3650);
  }

  if (!partial || body.active !== undefined) {
    out.active =
      body.active === true || body.active === 'true' || body.active === 1;
  }

  if (!partial && Object.keys(out).length === 0) {
    throw new Error('Data plan tidak valid.');
  }

  return out as PlanInput;
}

function describePartner(partner: any): string {
  if (!partner) return 'Unknown';
  switch (partner.type) {
    case 'user':
      return partner.user?.username
        ? `@${partner.user.username}`
        : partner.user?.first_name
          ? partner.user.first_name
          : `User ${partner.user?.id ?? ''}`;
    case 'chat':
      return partner.chat?.title || partner.chat?.username || `Chat ${partner.chat?.id ?? ''}`;
    case 'fragment':
      return 'Fragment';
    case 'affiliate_program':
      return 'Affiliate program';
    case 'telegram_ads':
      return 'Telegram Ads';
    case 'telegram_api':
      return 'Telegram API';
    default:
      return 'Other';
  }
}

function roundStars(value: number): number {
  return Math.round(value * 1_000_000_000) / 1_000_000_000;
}

  app.get('/api/plans', requireTgAuth, async (req: AuthenticatedRequest, res) => {
    const canManage =
      req.tgUser!.role === 'owner' || req.tgUser!.role === 'sudo';
    const items = await listPlans(canManage);
    res.json({ items, canManage });
  });

  app.get('/api/subscription', requireTgAuth, async (req: AuthenticatedRequest, res) => {
    const subscription = await getActiveSubscription(req.tgUser!.id);
    res.json({
      subscription: subscription
        ? {
            id: subscription._id,
            planId: subscription.planId,
            planName: subscription.planName,
            priceStars: subscription.priceStars,
            durationDays: subscription.durationDays,
            startedAt: subscription.startedAt,
            expiresAt: subscription.expiresAt,
          }
        : null,
      role: req.tgUser!.role,
    });
  });

  app.get('/api/revenue', requireTgAuth, requireManage, async (req, res) => {
    try {
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 100));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const data = await bot.api.getStarTransactions({ limit, offset });

      const transactions = data.transactions.map((tx) => {
        const incoming = Boolean(tx.source);
        const partner = incoming
          ? describePartner(tx.source)
          : describePartner(tx.receiver);
        const telegramId =
          incoming && tx.source?.type === 'user' ? tx.source.user.id : undefined;

        return {
          id: tx.id,
          direction: incoming ? 'in' : 'out',
          amountStars: roundStars(
            tx.amount + (tx.nanostar_amount ?? 0) / 1_000_000_000
          ),
          partner,
          telegramId,
          date: tx.date,
        };
      });

      const incomeStars = roundStars(
        transactions
          .filter((tx) => tx.direction === 'in')
          .reduce((sum, tx) => sum + tx.amountStars, 0)
      );
      const outcomeStars = roundStars(
        transactions
          .filter((tx) => tx.direction === 'out')
          .reduce((sum, tx) => sum + tx.amountStars, 0)
      );

      res.json({
        transactions,
        summary: {
          incomeStars,
          outcomeStars,
          balanceStars: roundStars(incomeStars - outcomeStars),
        },
        limit,
        offset,
      });
    } catch (err) {
      console.error('[Revenue] Gagal ambil transaksi Stars:', err);
      res.status(500).json({ error: 'Gagal mengambil transaksi Stars' });
    }
  });

  app.get('/api/payments', requireTgAuth, requireManage, async (req, res) => {
    try {
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const items = await listPayments(limit, offset);
      res.json({ items });
    } catch (err) {
      console.error('[Payments] Gagal ambil daftar:', err);
      res.status(500).json({ error: 'Gagal mengambil daftar pembayaran' });
    }
  });

  app.get('/api/refunds', requireTgAuth, requireManage, async (req, res) => {
    try {
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const items = await listRefunds(limit, offset);
      res.json({ items });
    } catch (err) {
      console.error('[Refunds] Gagal ambil daftar:', err);
      res.status(500).json({ error: 'Gagal mengambil daftar refund' });
    }
  });

  app.post('/api/revenue/refund', requireTgAuth, requireManage, async (req, res) => {
    const body = req.body as {
      telegramId?: number;
      telegramPaymentChargeId?: string;
      reason?: string;
    };
    const telegramId = Number(body?.telegramId);
    const chargeId = String(body?.telegramPaymentChargeId ?? '').trim();

    if (!Number.isInteger(telegramId) || telegramId <= 0 || !chargeId) {
      res.status(400).json({ error: 'ID user dan ID charge wajib diisi' });
      return;
    }

    try {
      const existingRefund = await getRefundByChargeId(chargeId);
      if (existingRefund?.status === 'succeeded') {
        res.status(409).json({ error: 'Charge ini sudah direfund', refund: existingRefund });
        return;
      }
      if (existingRefund?.status === 'pending') {
        res.status(409).json({ error: 'Refund masih berjalan', refund: existingRefund });
        return;
      }

      let payment = await getPaymentByChargeId(chargeId);
      if (!payment) {
        const candidates = (await listSuccessfulPayments(telegramId)).filter(
          (item) => item.status === 'successful'
        );
        if (candidates.length === 0) {
          res.status(404).json({ error: 'Payment tidak ditemukan untuk user ini' });
          return;
        }
        if (candidates.length > 1) {
          res.status(400).json({
            error: 'User punya banyak payment; kirim telegramPaymentChargeId yang jelas',
            payments: candidates.map((item) => ({
              id: item._id,
              chargeId: item.chargeId,
              createdAt: item.createdAt,
              amountStars: item.priceStars,
            })),
          });
          return;
        }
        payment = candidates[0];
      }

      if (payment.status !== 'successful') {
        res.status(400).json({ error: 'Payment belum berhasil atau sudah tidak bisa direfund', status: payment.status });
        return;
      }

      const refund = await createRefund({
        telegramId,
        chargeId,
        paymentId: payment._id ?? null,
        amountStars: payment.priceStars ?? null,
        reason: body.reason ?? null,
      });
      if (!refund._id) {
        res.status(500).json({ error: 'Gagal membuat catatan refund' });
        return;
      }

      try {
        const result = await bot.api.refundStarPayment(telegramId, chargeId);
        await markRefundSucceeded(refund._id, JSON.stringify(result));
        if (payment._id) await markPaymentRefunded(payment._id);
        res.json({ ok: true, refund });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown error';
        await markRefundFailed(refund._id, message);
        console.error('[Revenue] Gagal refund:', err);
        res.status(500).json({ error: 'Gagal melakukan refund Telegram Stars', detail: message });
      }
    } catch (err) {
      console.error('[Revenue] Gagal refund:', err);
      res.status(500).json({ error: 'Gagal melakukan refund Telegram Stars' });
    }
  });

  app.post('/api/plans', requireTgAuth, requireManage, async (req, res) => {
    try {
      const input = parsePlanInput(req.body as Record<string, unknown>);
      if (input.active === undefined) input.active = true;
      const plan = await createPlan(input);
      res.status(201).json({ plan });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Data plan tidak valid' });
    }
  });

  app.patch('/api/plans/:id', requireTgAuth, requireManage, async (req, res) => {
    try {
      const patch = parsePlanInput(req.body as Record<string, unknown>, true);
      const plan = await updatePlan(String(req.params.id), patch);
      if (!plan) {
        res.status(404).json({ error: 'Plan tidak ditemukan' });
        return;
      }
      res.json({ plan });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Data plan tidak valid' });
    }
  });

  app.delete('/api/plans/:id', requireTgAuth, requireManage, async (req, res) => {
    const deleted = await deletePlan(String(req.params.id));
    if (!deleted) {
      res.status(404).json({ error: 'Plan tidak ditemukan' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/plans/:id/subscribe', requireTgAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const plan = await getPlan(String(req.params.id));
      if (!plan || !plan.active || !plan._id) {
        res.status(404).json({ error: 'Plan tidak ditemukan atau nonaktif' });
        return;
      }

      const telegramId = req.tgUser!.id;
      const payload = JSON.stringify({
        v: 1,
        planId: plan._id,
        priceStars: plan.priceStars,
        durationDays: plan.durationDays,
        telegramId,
      });
      if (Buffer.byteLength(payload) > 128) {
        res.status(400).json({ error: 'Payload invoice terlalu besar' });
        return;
      }

      const title = plan.name.slice(0, 32);
      const description = [
        `${plan.durationDays} hari • ${plan.priceStars} Stars`,
        plan.description ? plan.description.slice(0, 200) : '',
      ]
        .filter(Boolean)
        .join(' ');

      await bot.api.sendInvoice(
        telegramId,
        title,
        description.slice(0, 255),
        payload,
        'XTR',
        [{ label: plan.name.slice(0, 128), amount: plan.priceStars }]
      );
      res.json({ ok: true });
    } catch (err) {
      console.error('[Plans] Gagal kirim invoice:', err);
      res.status(500).json({ error: 'Gagal mengirim invoice Telegram Stars' });
    }
  });

  app.use(express.static(path.join(process.cwd(), 'public')));

  return { app, vncProxy };
}
