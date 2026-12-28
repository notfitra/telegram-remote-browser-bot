import crypto from 'node:crypto';
import {
  Collection,
  Db,
  MongoClient,
  MongoServerError,
} from 'mongodb';
import {
  AllowedUserDoc,
  BlacklistDoc,
  PlanDoc,
  SavedBookmarkDoc,
  SubscriptionDoc,
  WatchSessionDoc,
} from './types';
import type { Lang } from './i18n/types';
import { normalizeLang } from './i18n/types';

let client: MongoClient | null = null;
let db: Db | null = null;

export async function connectDb(uri: string): Promise<Db> {
  if (db) return db;

  client = new MongoClient(uri, {
    maxPoolSize: 10,
    serverSelectionTimeoutMS: 10000,
  });

  await client.connect();
  db = client.db();

  await db.collection<WatchSessionDoc>('watch_sessions').createIndex(
    { telegramId: 1 },
    { unique: true }
  );
  await db.collection<SavedBookmarkDoc>('saved_bookmarks').createIndex(
    { telegramId: 1, url: 1 },
    { unique: true }
  );
  await db.collection('users').createIndex({ telegramId: 1 }, { unique: true });
  await migrateAllowedCollection(db);
  await db.collection<AllowedUserDoc>('whitelist').createIndex({ telegramId: 1 }, { unique: true });
  await db.collection<PlanDoc>('plans').createIndex({ active: 1, createdAt: -1 });
  await db.collection<SubscriptionDoc>('subscriptions').createIndex({ telegramId: 1, expiresAt: -1 });
  await db.collection<SubscriptionDoc>('subscriptions').createIndex({ paymentChargeId: 1 }, { unique: true });
  await db.collection<BlacklistDoc>('blacklist').createIndex(
    { telegramId: 1, type: 1 },
    { unique: true }
  );

  console.log('[MongoDB] Terhubung ke database:', db.databaseName);
  return db;
}

function getSessionsCollection(): Collection<WatchSessionDoc> {
  if (!db) throw new Error('Database belum terhubung');
  return db.collection<WatchSessionDoc>('watch_sessions');
}

function getBookmarksCollection(): Collection<SavedBookmarkDoc> {
  if (!db) throw new Error('Database belum terhubung');
  return db.collection<SavedBookmarkDoc>('saved_bookmarks');
}

function getUsersCollection(): Collection<{
  telegramId: number;
  language?: string;
  deviceLanguage?: string | null;
  firstName?: string | null;
  username?: string | null;
}> {
  if (!db) throw new Error('Database belum terhubung');
  return db.collection('users');
}

function getBlacklistCollection(): Collection<BlacklistDoc> {
  if (!db) throw new Error('Database belum terhubung');
  return db.collection<BlacklistDoc>('blacklist');
}

async function migrateAllowedCollection(db: Db): Promise<void> {
  const collections = await db
    .listCollections({ name: { $in: ['allowed_users', 'whitelist'] } })
    .toArray();
  const hasLegacy = collections.some((c) => c.name === 'allowed_users');
  const hasWhitelist = collections.some((c) => c.name === 'whitelist');

  if (hasLegacy && !hasWhitelist) {
    await db.collection('allowed_users').rename('whitelist');
    return;
  }

  if (!hasLegacy) return;

  // Kasus duplikat/migrasi sebagian: pindahkan sisa data, lalu bersihkan nama lama.
  const whitelist = db.collection<AllowedUserDoc>('whitelist');
  const legacy = db.collection<AllowedUserDoc>('allowed_users');
  const existing = new Set(
    (await whitelist.find({}, { projection: { telegramId: 1 } }).toArray()).map(
      (d) => d.telegramId
    )
  );
  const missing = (await legacy.find({}).toArray()).filter((d) => !existing.has(d.telegramId));
  if (missing.length > 0) {
    await whitelist.insertMany(missing, { ordered: false });
  }
  await legacy.drop();
}

function getAllowedCollection(): Collection<AllowedUserDoc> {
  if (!db) throw new Error('Database belum terhubung');
  return db.collection<AllowedUserDoc>('whitelist');
}

function getPlansCollection(): Collection<PlanDoc> {
  if (!db) throw new Error('Database belum terhubung');
  return db.collection<PlanDoc>('plans');
}

function getSubscriptionsCollection(): Collection<SubscriptionDoc> {
  if (!db) throw new Error('Database belum terhubung');
  return db.collection<SubscriptionDoc>('subscriptions');
}

function getSettingsCollection(): Collection<{
  _id: string;
  value: unknown;
  updatedAt?: Date;
}> {
  if (!db) throw new Error('Database belum terhubung');
  return db.collection('settings');
}

export async function getUserLanguage(
  telegramId: number,
  deviceLanguage?: string | null
): Promise<Lang> {
  const doc = await getUsersCollection().findOne({ telegramId });
  if (doc?.language) return normalizeLang(doc.language);
  if (deviceLanguage) return normalizeLang(deviceLanguage);
  return 'en';
}

export async function setUserLanguage(
  telegramId: number,
  language: Lang,
  deviceLanguage?: string | null,
  firstName?: string | null,
  username?: string | null
): Promise<void> {
  await getUsersCollection().updateOne(
    { telegramId },
    {
      $set: {
        language,
        deviceLanguage: deviceLanguage ?? null,
        firstName: firstName ?? null,
        username: username ?? null,
      },
    },
    { upsert: true }
  );
}

export async function upsertWatchSession(
  doc: Omit<WatchSessionDoc, '_id' | 'updatedAt'>
): Promise<void> {
  const col = getSessionsCollection();
  await col.updateOne(
    { telegramId: doc.telegramId },
    {
      $set: {
        ...doc,
        updatedAt: new Date(),
      },
    },
    { upsert: true }
  );
}

export async function updateSessionHeartbeat(
  telegramId: number,
  status: WatchSessionDoc['status'],
  targetUrl: string,
  lastError?: string
): Promise<void> {
  const col = getSessionsCollection();
  await col.updateOne(
    { telegramId },
    {
      $set: {
        status,
        targetUrl,
        lastHeartbeatAt: new Date(),
        updatedAt: new Date(),
        ...(lastError ? { lastError } : { lastError: undefined }),
      },
    }
  );
}

export async function getWatchSession(telegramId: number): Promise<WatchSessionDoc | null> {
  return getSessionsCollection().findOne({ telegramId });
}

export async function getActiveWatchSessions(): Promise<WatchSessionDoc[]> {
  return getSessionsCollection().find({ status: 'watching' }).toArray();
}

export async function deleteWatchSession(
  telegramId: number
): Promise<number> {
  const result = await getSessionsCollection().deleteOne({ telegramId });
  return result.deletedCount;
}

export async function deleteUserData(
  telegramId: number,
  includeBookmarks = true
): Promise<{ deletedSessions: number; deletedBookmarks: number }> {
  const sessionRes = await getSessionsCollection().deleteMany({ telegramId });
  let deletedBookmarks = 0;

  if (includeBookmarks) {
    const bookmarkRes = await getBookmarksCollection().deleteMany({ telegramId });
    deletedBookmarks = bookmarkRes.deletedCount;
  }

  return {
    deletedSessions: sessionRes.deletedCount,
    deletedBookmarks,
  };
}

export async function addBookmark(
  telegramId: number,
  label: string,
  url: string,
  platform: 'twitch' | 'custom'
): Promise<void> {
  const col = getBookmarksCollection();
  await col.updateOne(
    { telegramId, url },
    {
      $set: { label, platform },
      $setOnInsert: { createdAt: new Date() },
    },
    { upsert: true }
  );
}

export async function listBookmarks(telegramId: number): Promise<SavedBookmarkDoc[]> {
  return getBookmarksCollection()
    .find({ telegramId })
    .sort({ createdAt: -1 })
    .limit(20)
    .toArray();
}

export async function deleteBookmark(telegramId: number, url: string): Promise<void> {
  await getBookmarksCollection().deleteOne({ telegramId, url });
}

export async function addBlacklist(
  telegramId: number,
  type: 'user' | 'group',
  note?: string
): Promise<boolean> {
  const col = getBlacklistCollection();
  try {
    await col.insertOne({
      telegramId,
      type,
      note,
      createdAt: new Date(),
    });
    return true;
  } catch (err) {
    if (err instanceof MongoServerError && err.code === 11000) {
      return false; // duplikat (unique telegramId+type)
    }
    throw err;
  }
}

export async function isBlacklisted(
  telegramId: number,
  type: 'user' | 'group' = 'user'
): Promise<boolean> {
  return Boolean(
    await getBlacklistCollection().findOne({ telegramId, type })
  );
}

export async function listBlacklist(query = ''): Promise<BlacklistDoc[]> {
  const term = query.trim();
  const filter: Record<string, unknown> = {};
  if (term) {
    const numeric = Number(term);
    const regex = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const or: Record<string, unknown>[] = [
      { note: { $regex: regex, $options: 'i' } },
    ];
    if (Number.isFinite(numeric)) or.unshift({ telegramId: numeric });
    filter.$or = or;
  }
  return getBlacklistCollection()
    .find(filter)
    .sort({ createdAt: -1 })
    .limit(200)
    .toArray();
}

export async function removeBlacklist(
  telegramId: number,
  type: 'user' | 'group' = 'user'
): Promise<boolean> {
  return (await getBlacklistCollection().deleteOne({ telegramId, type }))
    .deletedCount > 0;
}

export async function addAllowedUser(
  telegramId: number,
  note?: string
): Promise<boolean> {
  const col = getAllowedCollection();
  try {
    await col.insertOne({
      telegramId,
      createdAt: new Date(),
      ...(note ? { note } : {}),
    });
    return true;
  } catch (err) {
    if (err instanceof MongoServerError && err.code === 11000) {
      return false; // duplikat
    }
    throw err;
  }
}

export async function listAllowedUsers(): Promise<AllowedUserDoc[]> {
  return getAllowedCollection()
    .find({})
    .sort({ telegramId: 1 })
    .toArray();
}

export async function removeAllowedUser(telegramId: number): Promise<boolean> {
  return (await getAllowedCollection().deleteOne({ telegramId }))
    .deletedCount > 0;
}

export async function getMeta<T>(key: string, fallback: T): Promise<T> {
  const doc = await getSettingsCollection().findOne({ _id: key });
  return (doc?.value as T | undefined) ?? fallback;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await getSettingsCollection().updateOne(
    { _id: key },
    { $set: { value, updatedAt: new Date() } },
    { upsert: true }
  );
}

export async function grantSubscription(input: {
  telegramId: number;
  planId: string;
  planName: string;
  priceStars: number;
  durationDays: number;
  paymentChargeId: string;
}): Promise<SubscriptionDoc> {
  const existingByCharge = await getSubscriptionsCollection().findOne({
    paymentChargeId: input.paymentChargeId,
  });
  if (existingByCharge) return existingByCharge;

  const existing = await getActiveSubscription(input.telegramId);
  const now = new Date();
  const active = existing && existing.expiresAt.getTime() > now.getTime();
  const startedAt = active ? existing.startedAt : now;
  const base = active ? existing.expiresAt : now;
  const expiresAt = new Date(
    base.getTime() + input.durationDays * 24 * 60 * 60 * 1000
  );
  const doc: SubscriptionDoc = {
    _id: crypto.randomUUID(),
    telegramId: input.telegramId,
    planId: input.planId,
    planName: input.planName,
    priceStars: input.priceStars,
    durationDays: input.durationDays,
    startedAt,
    expiresAt,
    paymentChargeId: input.paymentChargeId,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  await getSubscriptionsCollection().insertOne(doc);
  return doc;
}

export async function getActiveSubscription(
  telegramId: number
): Promise<SubscriptionDoc | null> {
  return getSubscriptionsCollection().findOne(
    { telegramId, expiresAt: { $gt: new Date() } },
    { sort: { expiresAt: -1 } }
  );
}

export async function getSubscriptionByChargeId(
  paymentChargeId: string
): Promise<SubscriptionDoc | null> {
  return getSubscriptionsCollection().findOne({ paymentChargeId });
}

export async function createPlan(input: {
  name: string;
  description?: string | null;
  priceStars: number;
  durationDays: number;
  active?: boolean;
}): Promise<PlanDoc> {
  const now = new Date();
  const doc: PlanDoc = {
    _id: crypto.randomUUID(),
    name: input.name,
    description: input.description ?? null,
    priceStars: input.priceStars,
    durationDays: input.durationDays,
    active: input.active ?? true,
    createdAt: now,
    updatedAt: now,
  };
  await getPlansCollection().insertOne(doc);
  return doc;
}

export async function listPlans(includeInactive = false): Promise<PlanDoc[]> {
  return getPlansCollection()
    .find(includeInactive ? {} : { active: true })
    .sort({ createdAt: -1 })
    .toArray();
}

export async function getPlan(planId: string): Promise<PlanDoc | null> {
  return getPlansCollection().findOne({ _id: planId });
}

export async function updatePlan(
  planId: string,
  patch: Partial<Pick<PlanDoc, 'name' | 'description' | 'priceStars' | 'durationDays' | 'active'>>
): Promise<PlanDoc | null> {
  const doc = await getPlansCollection().findOneAndUpdate(
    { _id: planId },
    { $set: { ...patch, updatedAt: new Date() } },
    { returnDocument: 'after' }
  );
  return (doc as PlanDoc | null) ?? null;
}

export async function deletePlan(planId: string): Promise<boolean> {
  return (await getPlansCollection().deleteOne({ _id: planId })).deletedCount > 0;
}

export async function closeDb(): Promise<void> {
  if (client) {
    await client.close();
    client = null;
    db = null;
  }
}
