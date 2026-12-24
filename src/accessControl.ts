import {
  addAllowedUser,
  getMeta,
  listAllowedUsers,
  removeAllowedUser,
  setMeta,
} from './db';

function parseIds(value?: string): number[] {
  return (value ?? '')
    .split(',')
    .map((part) => Number(part.trim()))
    .filter((id) => Number.isFinite(id) && id > 0);
}

const ownerFromList = parseIds(process.env.OWNER_TELEGRAM_IDS);
const explicitOwnerIds =
  ownerFromList.length > 0
    ? ownerFromList
    : parseIds(process.env.OWNER_TELEGRAM_ID);
const bootstrapAllowedIds = parseIds(process.env.ALLOWED_TELEGRAM_IDS);

if (explicitOwnerIds.length === 0 && bootstrapAllowedIds.length > 0) {
  console.warn(
    '[Access] OWNER_TELEGRAM_ID/OWNER_TELEGRAM_IDS belum diisi; allowed pertama dipakai sebagai owner.'
  );
}

const OWNER_IDS = new Set(
  explicitOwnerIds.length > 0 ? explicitOwnerIds : bootstrapAllowedIds.slice(0, 1)
);
const SUDO_IDS = new Set(parseIds(process.env.SUDO_TELEGRAM_IDS));

const CACHE_MS = 15_000;
let allowedSet = new Set<number>([...OWNER_IDS, ...SUDO_IDS]);
let expiresAt = 0;

export function getOwnerIds(): number[] {
  return [...OWNER_IDS];
}

export function getSudoIds(): number[] {
  return [...SUDO_IDS];
}

export function isOwner(telegramId: number): boolean {
  return OWNER_IDS.has(telegramId);
}

export function isSudo(telegramId: number): boolean {
  return SUDO_IDS.has(telegramId);
}

export function isAdmin(telegramId: number): boolean {
  return isOwner(telegramId) || isSudo(telegramId);
}

export function getAllowedSet(): Set<number> {
  return allowedSet;
}

export async function refreshAllowed(force = false): Promise<Set<number>> {
  if (!force && expiresAt > Date.now()) return allowedSet;

  const allowed = await listAllowedUsers();
  allowedSet = new Set<number>([
    ...OWNER_IDS,
    ...SUDO_IDS,
    ...allowed.map((user) => user.telegramId),
  ]);
  expiresAt = Date.now() + CACHE_MS;
  return allowedSet;
}

export async function getAllowedIds(): Promise<Set<number>> {
  if (expiresAt <= Date.now()) await refreshAllowed();
  return allowedSet;
}

export function invalidateAllowedCache(): void {
  allowedSet = new Set<number>([...OWNER_IDS, ...SUDO_IDS]);
  expiresAt = 0;
}

export async function getRole(
  telegramId: number
): Promise<'owner' | 'sudo' | 'allowed' | null> {
  if (isOwner(telegramId)) return 'owner';
  if (isSudo(telegramId)) return 'sudo';

  const allowed = await getAllowedIds();
  return allowed.has(telegramId) ? 'allowed' : null;
}

export async function canManage(telegramId: number): Promise<boolean> {
  return isAdmin(telegramId);
}

export async function initAccessControl(envAllowedIds: number[]): Promise<void> {
  const seeded = await getMeta('allowed_env_seeded', false);
  if (!seeded) {
    for (const telegramId of envAllowedIds) {
      await addAllowedUser(telegramId, 'Seed ALLOWED_TELEGRAM_IDS');
    }
    await setMeta('allowed_env_seeded', true);
  }

  await refreshAllowed(true);
}

export async function addAllowed(telegramId: number): Promise<boolean> {
  const added = await addAllowedUser(telegramId);
  if (added) {
    invalidateAllowedCache();
    await refreshAllowed(true);
  }
  return added;
}

export async function removeAllowed(telegramId: number): Promise<boolean> {
  const removed = await removeAllowedUser(telegramId);
  if (removed) {
    invalidateAllowedCache();
    await refreshAllowed(true);
  }
  return removed;
}