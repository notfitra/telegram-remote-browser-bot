import { t, type Lang } from './i18n';
import { escapeHtml } from './html';
import { LANG_OPTIONS, type LanguageOption } from './i18n/languages';
import { formatUptime, type SystemStats } from './systemStats';
import type { BrowserState, WatchSessionDoc } from './types';

export interface StatusInput {
  lang: Lang;
  state: BrowserState;
  session: WatchSessionDoc | null;
}

function labelWithColon(label: string): string {
  const trimmed = label.trim();
  return /[:：]$/.test(trimmed) ? trimmed : `${trimmed}:`;
}

export function statusText(input: StatusInput): string {
  const { lang, state, session } = input;
  const heartbeat = session?.lastHeartbeatAt
    ? session.lastHeartbeatAt.toLocaleString('en-GB', {
        timeZone: 'Asia/Jakarta',
      }) + ' WIB'
    : null;

  const lines = [
    t(lang, 'statusCommand.title'),
    '',
    `${labelWithColon(t(lang, 'statusCommand.statusLabel'))} ${t(
      lang,
      `status.${state.status}`
    )}`,
    `${labelWithColon(t(lang, 'statusCommand.urlLabel'))} <code>${escapeHtml(state.currentUrl)}</code>`,
  ];

  if (state.channelName) {
    lines.push(`${labelWithColon(t(lang, 'statusCommand.channelLabel'))} ${escapeHtml(state.channelName)}`);
  }
  if (heartbeat) {
    lines.push(`${labelWithColon(t(lang, 'statusCommand.heartbeatLabel'))} ${heartbeat}`);
  }

  return lines.join('\n');
}

export function usagePromptText(lang: Lang): string {
  return [t(lang, 'usage.title'), '', t(lang, 'usage.prompt')].join('\n');
}

export function usageText(lang: Lang, stats: SystemStats): string {
  const rows: Array<[string, string]> = [
    [
      t(lang, 'usage.cpu'),
      `${stats.cpuUsagePercent}% (${stats.cpuCores} core, load 1m: ${stats.loadAvg1m})`,
    ],
    [
      t(lang, 'usage.ramUsed'),
      `${stats.memUsedMB} MB / ${stats.memTotalMB} MB (${stats.memUsagePercent}%)`,
    ],
    [t(lang, 'usage.ramFree'), `${stats.memFreeMB} MB`],
    [
      t(lang, 'usage.storageUsed'),
      `${stats.diskUsedGB} GB / ${stats.diskTotalGB} GB (${stats.diskUsagePercent}%)`,
    ],
    [t(lang, 'usage.storageFree'), `${stats.diskFreeGB} GB`],
    [t(lang, 'usage.process'), `${stats.processRssMB} MB`],
    [
      t(lang, 'usage.browserSessions'),
      `${stats.activeBrowserSessions}`,
    ],
    [t(lang, 'usage.uptime'), `${formatUptime(stats.uptimeSeconds)}`],
  ];

  return [
    t(lang, 'usage.title'),
    '',
    ...rows.map(([label, value]) => `${labelWithColon(label)} ${value}`),
  ].join('\n');
}

export function startText(lang: Lang, sourceCodeUrl?: string): string {
  const commands = [
    [`/watch <channel>`, t(lang, 'start.cmdWatch')],
    [`/open <url>`, t(lang, 'start.cmdOpen')],
    [`/token <auth_token>`, t(lang, 'start.cmdToken')],
    [`/cookie <url> <cookie>`, t(lang, 'start.cmdCookie')],
    [`/stop`, t(lang, 'start.cmdStop')],
    [`/logout`, t(lang, 'start.cmdLogout')],
  ];

  const lines = [
    t(lang, 'start.title'),
    '',
    t(lang, 'start.intro'),
    '',
    `1. ${t(lang, 'start.step1')}`,
    `2. ${t(lang, 'start.step2')}`,
    '',
    t(lang, 'start.commandsTitle'),
    ...commands.map(([command, description]) => `${command} — ${description}`),
    '',
  ];
  if (sourceCodeUrl) {
    lines.push(`${t(lang, 'start.sourceCode')}: ${sourceCodeUrl}`);
  }
  return lines.join('\n');
}

export function languageMenuText(lang: Lang): string {
  return [t(lang, 'lang.title'), '', t(lang, 'lang.selectPrompt')].join('\n');
}

export function langChangedText(
  lang: Lang,
  option: LanguageOption
): string {
  return [t(lang, 'lang.changed'), t(lang, 'lang.nowIn', { language: option.label })].join(
    '\n'
  );
}