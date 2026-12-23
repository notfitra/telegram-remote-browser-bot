import {
  addBlacklist as dbAddBlacklist,
  isBlacklisted as dbIsBlacklisted,
  removeBlacklist as dbRemoveBlacklist,
} from './db';

const TTL_MS = 15_000;
const cache = new Map<
  string,
  { blacklisted: boolean; expiresAt: number }
>();

function cacheKey(
  telegramId: number,
  type: 'user' | 'group'
): string {
  return `${type}:${telegramId}`;
}

export async function isBlacklistedCached(
  telegramId: number,
  type: 'user' | 'group' = 'user'
): Promise<boolean> {
  const key = cacheKey(telegramId, type);
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) {
    return hit.blacklisted;
  }

  try {
    const blacklisted = await dbIsBlacklisted(telegramId, type);
    cache.set(key, { blacklisted, expiresAt: Date.now() + TTL_MS });
    return blacklisted;
  } catch (err) {
    console.error('[Blacklist] Gagal cek blacklist:', err);
    return false;
  }
}

export async function addBlacklistCached(
  telegramId: number,
  type: 'user' | 'group',
  note?: string
): Promise<boolean> {
  const added = await dbAddBlacklist(telegramId, type, note);
  const key = cacheKey(telegramId, type);

  if (added) {
    cache.set(key, { blacklisted: true, expiresAt: Date.now() + TTL_MS });
  } else {
    cache.delete(key);
  }
  return added;
}

export async function removeBlacklistCached(
  telegramId: number,
  type: 'user' | 'group' = 'user'
): Promise<boolean> {
  const removed = await dbRemoveBlacklist(telegramId, type);
  if (removed) {
    cache.delete(cacheKey(telegramId, type));
  }
  return removed;
}