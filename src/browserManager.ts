import fs from 'node:fs';
import path from 'node:path';
import { BrowserContext, Page, chromium } from 'playwright';
import { DisplayManager } from './displayManager';
import {
  addBookmark,
  deleteUserData,
  deleteWatchSession,
  getActiveWatchSessions,
  updateSessionHeartbeat,
  upsertWatchSession,
} from './db';
import { BrowserState } from './types';

type TwitchLiveStatus = 'live' | 'offline' | 'unknown' | 'changed';

interface TwitchLiveCheck {
  status: TwitchLiveStatus;
  url: string;
}

interface ManagedSession {
  telegramId: number;
  context: BrowserContext;
  page: Page;
  state: BrowserState;
  heartbeatTimer?: NodeJS.Timeout;
}

export class BrowserManager {
  private sessions = new Map<number, ManagedSession>();
  private profilesDir: string;
  private displayManager: DisplayManager;
  private cleanInterval?: NodeJS.Timeout;
  private notify?: (telegramId: number, message: string) => void;

  constructor(profilesDir: string, displayManager: DisplayManager) {
    this.profilesDir = profilesDir;
    this.displayManager = displayManager;
    fs.mkdirSync(this.profilesDir, { recursive: true });

    // Bersihkan sampah cache browser saat startup dan rutin tiap 12 jam
    this.cleanBrowserCaches().catch(() => {});
    this.cleanInterval = setInterval(() => {
      this.cleanBrowserCaches().catch(() => {});
    }, 12 * 3600 * 1000);
  }

  getActiveSessionCount(): number {
    return this.sessions.size;
  }

  setNotifier(notify: (telegramId: number, message: string) => void): void {
    this.notify = notify;
  }

  /**
   * Membersihkan sampah cache Chrome (video chunks, shaders, media cache)
   * secara aman tanpa menghapus Cookies atau Local Storage (user tetap login).
   */
  async cleanBrowserCaches(): Promise<void> {
    try {
      const entries = await fs.promises.readdir(this.profilesDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const defaultDir = path.join(this.profilesDir, entry.name, 'Default');
        const trashFolders = ['Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'Media Cache'];
        for (const folder of trashFolders) {
          const target = path.join(defaultDir, folder);
          try {
            await fs.promises.rm(target, { recursive: true, force: true });
          } catch {}
        }
      }
    } catch {}
  }

  private getProfilePath(telegramId: number): string {
    return path.join(this.profilesDir, String(telegramId));
  }

  private async ensureContext(telegramId: number): Promise<ManagedSession> {
    const existing = this.sessions.get(telegramId);
    if (existing) {
      return existing;
    }

    const userDataDir = this.getProfilePath(telegramId);
    fs.mkdirSync(userDataDir, { recursive: true });

    // Pastikan monitor virtual Xvfb terisolasi siap untuk user ini
    const userDisplay = await this.displayManager.ensureDisplay(telegramId);

    const context = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chrome',
      headless: false,
      chromiumSandbox: true,
      viewport: { width: 1280, height: 720 },
      ignoreDefaultArgs: ['--enable-automation'],
      env: {
        ...process.env,
        DISPLAY: userDisplay.displayStr,
      },
      userAgent:
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
      locale: 'id-ID',
      timezoneId: 'Asia/Jakarta',
      args: [
        '--disable-dev-shm-usage',
        '--autoplay-policy=no-user-gesture-required',
        '--mute-audio',
        '--window-position=0,0',
        '--window-size=1280,720',
        '--disk-cache-size=104857600',
        '--media-cache-size=52428800',
      ],
    });

    // Anti-bot & Stealth injection agar Twitch mengenali sebagai Google Chrome asli
    await context.addInitScript(() => {
      // 1. Hapus flag navigator.webdriver
      try {
        delete (Object.getPrototypeOf(navigator) as any).webdriver;
      } catch {}
      Object.defineProperty(navigator, 'webdriver', {
        get: () => undefined,
      });

      // 2. Mock window.chrome runtime
      (window as any).chrome = {
        app: { isInstalled: false },
        runtime: {},
        loadTimes: function () {},
        csi: function () {},
      };

      // 3. Mock navigator.plugins
      Object.defineProperty(navigator, 'plugins', {
        get: () => [1, 2, 3, 4, 5],
      });

      // 4. Mock navigator.languages
      Object.defineProperty(navigator, 'languages', {
        get: () => ['id-ID', 'id', 'en-US', 'en'],
      });
    });

    const pages = context.pages();
    const page = pages.length > 0 ? pages[0] : await context.newPage();

    const managed: ManagedSession = {
      telegramId,
      context,
      page,
      state: {
        running: true,
        currentUrl: page.url() || 'about:blank',
        platform: 'custom',
        status: 'idle',
      },
    };

    context.on('close', () => {
      if (managed.heartbeatTimer) clearInterval(managed.heartbeatTimer);
      this.sessions.delete(telegramId);
    });

    this.sessions.set(telegramId, managed);
    return managed;
  }

  async openUrl(
    telegramId: number,
    url: string,
    options?: {
      username?: string;
      platform?: 'twitch' | 'custom';
      channelName?: string;
      watchInBackground?: boolean;
      label?: string;
      verifyTwitchLive?: boolean;
    }
  ): Promise<BrowserState> {
    const managed = await this.ensureContext(telegramId);
    const normalizedUrl = url.startsWith('http://') || url.startsWith('https://')
      ? url
      : `https://${url}`;

    const platform =
      options?.platform ??
      (normalizedUrl.includes('twitch.tv') ? 'twitch' : 'custom');

    await managed.page.goto(normalizedUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 8000,
    });
    const now = new Date();

    if (options?.verifyTwitchLive && platform === 'twitch' && options.channelName) {
      const check = await this.checkTwitchLive(managed.page, options.channelName);
      if (check.status === 'offline' || check.status === 'changed') {
        this.stopHeartbeat(managed);
        await managed.page
          .goto('about:blank', { waitUntil: 'domcontentloaded' })
          .catch(() => {});
        managed.state = {
          running: true,
          currentUrl: check.url,
          platform,
          channelName: undefined,
          status: 'error',
          startedAt: now,
          lastHeartbeatAt: now,
          lastError:
            check.status === 'offline'
              ? 'Twitch channel offline'
              : `Twitch channel berubah: ${check.url}`,
        };
        await updateSessionHeartbeat(
          telegramId,
          'error',
          check.url,
          managed.state.lastError
        ).catch(() => {});
        throw new Error(
          check.status === 'offline'
            ? `Channel Twitch "${options.channelName}" sedang offline`
            : `Halaman Twitch berpindah channel: ${check.url}`
        );
      }
      if (check.status === 'unknown') {
        console.warn(
          `[BrowserManager] Status Twitch tidak dapat dipastikan untuk ${options.channelName}; melanjutkan dengan monitoring.`
        );
      }
    }

    managed.state = {
      running: true,
      currentUrl: normalizedUrl,
      platform,
      channelName: options?.channelName,
      status: options?.watchInBackground ? 'watching' : 'idle',
      startedAt: now,
      lastHeartbeatAt: now,
    };

    if (options?.watchInBackground) {
      await upsertWatchSession({
        telegramId,
        username: options.username,
        targetUrl: normalizedUrl,
        platform,
        channelName: options.channelName,
        status: 'watching',
        startedAt: now,
        lastHeartbeatAt: now,
      });

      await addBookmark(
        telegramId,
        options.label || options.channelName || normalizedUrl,
        normalizedUrl,
        platform
      );

      this.startHeartbeat(managed);
    } else {
      this.stopHeartbeat(managed);
      await upsertWatchSession({
        telegramId,
        username: options?.username,
        targetUrl: normalizedUrl,
        platform,
        channelName: options?.channelName,
        status: 'idle',
        startedAt: now,
        lastHeartbeatAt: now,
      });
    }

    return managed.state;
  }

  async setTwitchAuthToken(telegramId: number, token: string): Promise<BrowserState> {
    const session = await this.ensureContext(telegramId);
    const cleanToken = token.trim().replace(/^oauth:/, '');
    await session.context.addCookies([
      {
        name: 'auth-token',
        value: cleanToken,
        domain: '.twitch.tv',
        path: '/',
        secure: true,
        httpOnly: false,
        sameSite: 'Lax',
      },
    ]);
    return await this.openUrl(telegramId, 'https://www.twitch.tv', {
      platform: 'twitch',
      label: 'Twitch (Logged In)',
      watchInBackground: false,
    });
  }

  async setCustomCookies(
    telegramId: number,
    targetUrl: string,
    rawCookie: string
  ): Promise<BrowserState> {
    const session = await this.ensureContext(telegramId);
    const normalizedUrl = targetUrl.startsWith('http://') || targetUrl.startsWith('https://')
      ? targetUrl
      : `https://${targetUrl}`;

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(normalizedUrl);
    } catch {
      throw new Error(`URL target tidak valid: ${targetUrl}`);
    }

    const domain = parsedUrl.hostname.startsWith('.') ? parsedUrl.hostname : `.${parsedUrl.hostname}`;
    const cleanCookie = rawCookie.trim();
    const cookiesToAdd: Array<{
      name: string;
      value: string;
      domain: string;
      path: string;
      secure?: boolean;
      httpOnly?: boolean;
      sameSite?: 'Lax' | 'None' | 'Strict';
    }> = [];

    // Format 1: Format JSON (ekstensi EditThisCookie / Cookie-Editor)
    if (cleanCookie.startsWith('[') || cleanCookie.startsWith('{')) {
      try {
        const parsed = JSON.parse(cleanCookie);
        const list = Array.isArray(parsed) ? parsed : [parsed];
        for (const item of list) {
          if (item && item.name && item.value !== undefined) {
            cookiesToAdd.push({
              name: String(item.name),
              value: String(item.value),
              domain: item.domain || domain,
              path: item.path || '/',
              secure: item.secure ?? true,
              httpOnly: item.httpOnly ?? false,
              sameSite: 'Lax',
            });
          }
        }
      } catch {
        // Fallback jika parse JSON gagal
      }
    }

    // Format 2: Format String (name=val atau name1=val1; name2=val2 atau token murni)
    if (cookiesToAdd.length === 0) {
      const pairs = cleanCookie.split(';');
      for (const pair of pairs) {
        const trimmed = pair.trim();
        if (!trimmed) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx > 0) {
          const name = trimmed.substring(0, eqIdx).trim();
          const value = trimmed.substring(eqIdx + 1).trim();
          cookiesToAdd.push({
            name,
            value,
            domain,
            path: '/',
            secure: true,
            httpOnly: false,
            sameSite: 'Lax',
          });
        } else {
          const defaultName = domain.includes('twitch.tv') ? 'auth-token' : 'session_token';
          cookiesToAdd.push({
            name: defaultName,
            value: trimmed,
            domain,
            path: '/',
            secure: true,
            httpOnly: false,
            sameSite: 'Lax',
          });
        }
      }
    }

    if (cookiesToAdd.length === 0) {
      throw new Error('Data cookie kosong atau format tidak dikenali');
    }

    await session.context.addCookies(cookiesToAdd);

    const platform = domain.includes('twitch.tv') ? 'twitch' : 'custom';
    return await this.openUrl(telegramId, normalizedUrl, {
      platform,
      label: `${parsedUrl.hostname} (Cookie Injected)`,
      watchInBackground: false,
    });
  }

  private async checkTwitchLive(page: Page, channel: string): Promise<TwitchLiveCheck> {
    const expectedPath = `/${channel.toLowerCase()}`;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const url = new URL(page.url());
        const isTwitch = url.hostname === 'www.twitch.tv' || url.hostname === 'twitch.tv';
        const path = url.pathname.replace(/\/+$/, '').toLowerCase();
        const state = await page.evaluate(() => {
          const videos = Array.from(document.querySelectorAll('video'));
          const main =
            videos.find(
              (video) =>
                video.readyState >= 2 &&
                !video.paused &&
                !video.ended &&
                video.currentTime > 0,
            ) || videos[0];
          const text = (document.body?.innerText || '').toLowerCase();
          const offline =
            /this channel is offline|channel is offline|\boffline\b/i.test(text) &&
            !main;

          return {
            hasVideo: videos.length > 0,
            playing:
              !!main &&
              !main.paused &&
              !main.ended &&
              main.readyState >= 2 &&
              main.currentTime > 0,
            offline,
          };
        });

        if (isTwitch && path === expectedPath && state.playing) {
          return { status: 'live', url: page.url() };
        }
        if (state.offline && !state.hasVideo) {
          return { status: 'offline', url: page.url() };
        }
        if (isTwitch && path !== expectedPath && state.playing) {
          return { status: 'changed', url: page.url() };
        }

        await page.waitForTimeout(2500);
      } catch {
        return { status: 'unknown', url: page.url() };
      }
    }

    return { status: 'unknown', url: page.url() };
  }

  async watchTwitchChannel(
    telegramId: number,
    channelInput: string,
    username?: string
  ): Promise<BrowserState> {
    const cleanChannel = channelInput
      .trim()
      .replace(/^https?:\/\/(www\.)?twitch\.tv\//i, '')
      .replace(/\/.*$/, '')
      .toLowerCase();

    if (!cleanChannel) {
      throw new Error('Nama channel Twitch tidak valid');
    }

    const twitchUrl = `https://www.twitch.tv/${cleanChannel}`;
    const state = await this.openUrl(telegramId, twitchUrl, {
      username,
      platform: 'twitch',
      channelName: cleanChannel,
      watchInBackground: true,
      verifyTwitchLive: true,
      label: `Twitch: ${cleanChannel}`,
    });

    this.trySetTwitchLowestQuality(telegramId).catch(() => {});
    return state;
  }

  private async trySetTwitchLowestQuality(telegramId: number): Promise<void> {
    const managed = this.sessions.get(telegramId);
    if (!managed) return;

    try {
      await managed.page.waitForTimeout(5000);
      await managed.page.evaluate(() => {
        localStorage.setItem('video-quality', '{"default":"160p30"}');
      });
    } catch {
      // Abaikan jika halaman belum siap atau storage diblokir
    }
  }

  private startHeartbeat(managed: ManagedSession): void {
    this.stopHeartbeat(managed);
    let liveChecks = 0;

    managed.heartbeatTimer = setInterval(async () => {
      try {
        await managed.page.evaluate(() => {
          // 1. Klik otomatis tombol konfirmasi "Still Watching" Twitch jika muncul setelah berjam-jam
          const buttons = document.querySelectorAll('button');
          for (const btn of buttons) {
            const txt = (btn.textContent || '').toLowerCase();
            const target = btn.getAttribute('data-a-target') || '';
            if (
              txt.includes('still watching') ||
              target === 'player-overlay-still-watching-button'
            ) {
              btn.click();
            }
          }

          // 2. Pastikan video selalu diputar
          const video = document.querySelector('video');
          if (video && video.paused) {
            video.play().catch(() => {});
          }
        });

        const currentUrl = managed.page.url();
        managed.state.currentUrl = currentUrl;
        managed.state.lastHeartbeatAt = new Date();
        managed.state.status = 'watching';

        if (managed.state.platform === 'twitch' && managed.state.channelName) {
          liveChecks += 1;
          if (liveChecks % 5 === 0) {
            const check = await this.checkTwitchLive(
              managed.page,
              managed.state.channelName
            );
            if (check.status === 'offline' || check.status === 'changed') {
              console.error(
                `[BrowserManager] Twitch channel ${managed.state.channelName} ${
                  check.status === 'offline' ? 'offline' : 'berubah'
                } (${check.url}); menghentikan sesi ${managed.telegramId}`
              );
              this.stopHeartbeat(managed);
              await managed.page
                .goto('about:blank', { waitUntil: 'domcontentloaded' })
                .catch(() => {});
              managed.state.status = 'error';
              managed.state.currentUrl = check.url;
              managed.state.lastError =
                check.status === 'offline'
                  ? 'Twitch channel offline'
                  : `Twitch channel berubah: ${check.url}`;
              await updateSessionHeartbeat(
                managed.telegramId,
                'error',
                check.url,
                managed.state.lastError
              ).catch(() => {});
              const channel = managed.state.channelName ?? 'unknown';
              const reason =
                check.status === 'offline'
                  ? 'channel offline'
                  : `channel berubah: ${check.url}`;
              this.notify?.(
                managed.telegramId,
                `Sesi menonton ${channel} berhenti: ${reason}. Browser ditutup.`
              );
              return;
            }
          }
        }

        await updateSessionHeartbeat(
          managed.telegramId,
          'watching',
          currentUrl
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        managed.state.status = 'error';
        managed.state.lastError = msg;
        await updateSessionHeartbeat(
          managed.telegramId,
          'error',
          managed.state.currentUrl,
          msg
        ).catch(() => {});
      }
    }, 45_000);
  }

  private stopHeartbeat(managed: ManagedSession): void {
    if (managed.heartbeatTimer) {
      clearInterval(managed.heartbeatTimer);
      managed.heartbeatTimer = undefined;
    }
  }

  async stopWatching(telegramId: number): Promise<BrowserState> {
    const managed = this.sessions.get(telegramId);
    if (!managed) {
      await deleteWatchSession(telegramId).catch((err) =>
        console.warn(
          `[BrowserManager] Gagal bersihkan sesi DB ${telegramId}:`,
          err
        )
      );
      return {
        running: false,
        currentUrl: 'about:blank',
        platform: 'custom',
        status: 'idle',
      };
    }

    let stopReason: string | undefined;
    if (managed.state.platform === 'twitch' && managed.state.channelName) {
      const check = await this.checkTwitchLive(
        managed.page,
        managed.state.channelName
      );
      if (check.status === 'offline') {
        stopReason = 'Twitch channel offline';
      } else if (check.status === 'changed') {
        stopReason = `Twitch channel berubah: ${check.url}`;
      } else if (check.status === 'unknown') {
        stopReason = 'Status Twitch tidak dapat dipastikan';
      }
    }

    this.stopHeartbeat(managed);
    if (stopReason) {
      console.log(`[BrowserManager] Stop ${telegramId}: ${stopReason}`);
    }

    try {
      // Tutup context ini milik satu user; jangan sentuh sesi user lain.
      await managed.context.close();
    } catch (err) {
      console.warn(`[BrowserManager] Gagal tutup context ${telegramId}:`, err);
    } finally {
      this.sessions.delete(telegramId);
      this.displayManager.stopDisplay(telegramId);
      await deleteWatchSession(telegramId).catch((err) =>
        console.warn(
          `[BrowserManager] Gagal hapus sesi DB ${telegramId}:`,
          err
        )
      );
    }

    return {
      running: false,
      currentUrl: 'about:blank',
      platform: 'custom',
      status: 'idle',
    };
  }

  async logoutAndPurge(
    telegramId: number,
    includeBookmarks = true
  ): Promise<{ deletedSessions: number; deletedBookmarks: number }> {
    const managed = this.sessions.get(telegramId);
    if (managed) {
      this.stopHeartbeat(managed);
      await managed.context.close().catch(() => {});
      this.sessions.delete(telegramId);
    }

    this.displayManager.stopDisplay(telegramId);

    const userDataDir = this.getProfilePath(telegramId);
    await fs.promises.rm(userDataDir, { recursive: true, force: true });

    return deleteUserData(telegramId, includeBookmarks);
  }

  getState(telegramId: number): BrowserState {
    const managed = this.sessions.get(telegramId);
    if (!managed) {
      return {
        running: false,
        currentUrl: 'about:blank',
        platform: 'custom',
        status: 'idle',
      };
    }
    return {
      ...managed.state,
      currentUrl: managed.page.url() || managed.state.currentUrl,
    };
  }

  async resumeActiveSessions(): Promise<void> {
    const active = await getActiveWatchSessions();
    if (active.length === 0) return;

    console.log(`[BrowserManager] Melanjutkan ${active.length} sesi aktif dari MongoDB...`);
    for (const session of active) {
      try {
        await this.openUrl(session.telegramId, session.targetUrl, {
          username: session.username,
          platform: session.platform,
          channelName: session.channelName,
          watchInBackground: true,
        });
      } catch (err) {
        console.error(
          `[BrowserManager] Gagal melanjutkan sesi ${session.telegramId}:`,
          err
        );
      }
    }
  }

  async closeAll(): Promise<void> {
    if (this.cleanInterval) {
      clearInterval(this.cleanInterval);
      this.cleanInterval = undefined;
    }
    for (const managed of this.sessions.values()) {
      this.stopHeartbeat(managed);
      await managed.context.close().catch(() => {});
    }
    this.sessions.clear();
    this.displayManager.stopAll();
  }
}
