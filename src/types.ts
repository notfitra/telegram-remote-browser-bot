export interface WatchSessionDoc {
  _id?: string;
  telegramId: number;
  username?: string;
  targetUrl: string;
  platform: 'twitch' | 'custom';
  channelName?: string;
  status: 'watching' | 'idle' | 'error';
  lastHeartbeatAt: Date;
  startedAt: Date;
  updatedAt: Date;
  lastError?: string;
}

export interface SavedBookmarkDoc {
  _id?: string;
  telegramId: number;
  label: string;
  url: string;
  platform: 'twitch' | 'custom';
  createdAt: Date;
}

export interface BlacklistDoc {
  _id?: string;
  telegramId: number;
  type: 'user' | 'group';
  note?: string;
  createdAt: Date;
}

export interface WhitelistUserDoc {
  _id?: string;
  telegramId: number;
  note?: string;
  createdAt: Date;
}

export interface PlanDoc {
  _id?: string;
  name: string;
  description?: string | null;
  priceStars: number;
  durationDays: number;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface SubscriptionDoc {
  _id?: string;
  telegramId: number;
  planId: string;
  planName: string;
  priceStars: number;
  durationDays: number;
  startedAt: Date;
  expiresAt: Date;
  paymentChargeId: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface BrowserState {
  running: boolean;
  currentUrl: string;
  platform: 'twitch' | 'custom';
  channelName?: string;
  status: 'watching' | 'idle' | 'error';
  startedAt?: Date;
  lastHeartbeatAt?: Date;
  lastError?: string;
}
