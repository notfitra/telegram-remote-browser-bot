import { t, type Lang } from './i18n';
import { LANG_OPTIONS, type LanguageOption } from './i18n/languages';
import { escapeHtml } from './html';
import { formatUptime, type SystemStats } from './systemStats';
import type { BrowserState, WatchSessionDoc } from './types';

const PENCIL_EMOJI_ID = '5395444784611480792';
const ROBOT_EMOJI_ID = '5372981976804366741';
const SOURCE_CODE_EMOJI_ID = '6318902906900711458';
const MINI_APP_EMOJI_ID = '5447410659077661506';
const LANGUAGE_EMOJI_ID = '5271992628362099242';
const PREMIUM_PENCIL = `<tg-emoji emoji-id="${PENCIL_EMOJI_ID}">✏️</tg-emoji>`;
const PREMIUM_ROBOT = `<tg-emoji emoji-id="${ROBOT_EMOJI_ID}">🤖</tg-emoji>`;
const PREMIUM_SOURCE_CODE = `<tg-emoji emoji-id="${SOURCE_CODE_EMOJI_ID}">🌐</tg-emoji>`;
const PREMIUM_MINI_APP = `<tg-emoji emoji-id="${MINI_APP_EMOJI_ID}">🌐</tg-emoji>`;
const PREMIUM_LANGUAGE = `<tg-emoji emoji-id="${LANGUAGE_EMOJI_ID}">🏳️‍🌈</tg-emoji>`;

export interface RichStatusInput {
  lang: Lang;
  state: BrowserState;
  session: WatchSessionDoc | null;
  miniAppUrl: string;
}

function miniAppButton(lang: Lang, miniAppUrl: string): string {
  return `<tg-button type="web_app" url="${escapeHtml(miniAppUrl)}">${PREMIUM_MINI_APP} ${escapeHtml(
    t(lang, 'statusCommand.openMiniApp')
  )}</tg-button>`;
}

function browserButton(lang: Lang, browserUrl: string): string {
  return `<tg-button type="web_app" url="${escapeHtml(browserUrl)}">${PREMIUM_MINI_APP} ${escapeHtml(
    t(lang, 'statusCommand.openBrowser')
  )}</tg-button>`;
}

function languageButton(lang: Lang): string {
  return `<tg-button type="callback_data" data="lang_menu">${PREMIUM_LANGUAGE} ${escapeHtml(
    t(lang, 'common.language')
  )}</tg-button>`;
}

function refreshButton(lang: Lang): string {
  return `<tg-button type="callback_data" data="status_refresh">${escapeHtml(
    t(lang, 'common.refresh')
  )}</tg-button>`;
}

function statusTable(input: RichStatusInput): string {
  const { lang, state, session } = input;
  const heartbeat = session?.lastHeartbeatAt
    ? escapeHtml(
        session.lastHeartbeatAt.toLocaleString('en-GB', {
          timeZone: 'Asia/Jakarta',
        })
      ) + ' WIB'
    : null;

  const rows: Array<[string, string]> = [
    [
      t(lang, 'statusCommand.statusLabel'),
      `<b>${escapeHtml(t(lang, `status.${state.status}`))}</b>`,
    ],
    [
      t(lang, 'statusCommand.urlLabel'),
      `<code>${escapeHtml(state.currentUrl)}</code>`,
    ],
  ];

  if (state.channelName) {
    rows.push([
      t(lang, 'statusCommand.channelLabel'),
      `<b>${escapeHtml(state.channelName)}</b>`,
    ]);
  }
  if (heartbeat) {
    rows.push([t(lang, 'statusCommand.heartbeatLabel'), heartbeat]);
  }

  return [
    '<table bordered>',
    ...rows.map(
      ([label, value]) =>
        `<tr><th align="left" valign="top">${label}</th><td align="left" valign="top">${value}</td></tr>`
    ),
    '</table>',
  ].join('\n');
}

export function statusRichHtml(input: RichStatusInput): string {
  const separator = input.miniAppUrl.includes('?') ? '&' : '?';
  const browserUrl = `${input.miniAppUrl}${separator}startapp=browser`;
  return [
    `<b>${escapeHtml(t(input.lang, 'statusCommand.title'))}</b>`,
    '',
    statusTable(input),
    '',
    '<tg-button-row align="center">',
    `  ${browserButton(input.lang, browserUrl)}`,
    `  ${refreshButton(input.lang)}`,
    '</tg-button-row>',
  ].join('\n');
}

export function statusClassicHtml(input: RichStatusInput): string {
  return [
    `<b>${escapeHtml(t(input.lang, 'statusCommand.title'))}</b>`,
    '',
    statusTable(input),
  ].join('\n');
}

export function usagePromptRich(lang: Lang): string {
  return [
    `<b>${escapeHtml(t(lang, 'usage.title'))}</b>`,
    '',
    `<p>${escapeHtml(t(lang, 'usage.prompt'))}</p>`,
    '',
    '<tg-button-row align="center">',
    `  <tg-button type="callback_data" data="usage_show" style="primary">${escapeHtml(
      t(lang, 'usage.show')
    )}</tg-button>`,
    '</tg-button-row>',
  ].join('\n');
}

export function usageRichHtml(lang: Lang, stats: SystemStats): string {
  const rows: Array<[string, string]> = [
    [
      t(lang, 'usage.cpu'),
      `<b>${stats.cpuUsagePercent}%</b> (${stats.cpuCores} core, load 1m: ${stats.loadAvg1m})`,
    ],
    [
      t(lang, 'usage.ramUsed'),
      `<b>${stats.memUsedMB} MB / ${stats.memTotalMB} MB</b> (${stats.memUsagePercent}%)`,
    ],
    [t(lang, 'usage.ramFree'), `<b>${stats.memFreeMB} MB</b>`],
    [
      t(lang, 'usage.storageUsed'),
      `<b>${stats.diskUsedGB} GB / ${stats.diskTotalGB} GB</b> (${stats.diskUsagePercent}%)`,
    ],
    [t(lang, 'usage.storageFree'), `<b>${stats.diskFreeGB} GB</b>`],
    [t(lang, 'usage.process'), `<b>${stats.processRssMB} MB</b>`],
    [
      t(lang, 'usage.browserSessions'),
      `<b>${stats.activeBrowserSessions}</b>`,
    ],
    [t(lang, 'usage.uptime'), `<b>${formatUptime(stats.uptimeSeconds)}</b>`],
  ];

  return [
    `<b>${escapeHtml(t(lang, 'usage.title'))}</b>`,
    '',
    '<table bordered>',
    ...rows.map(
      ([label, value]) =>
        `<tr><th align="left" valign="top">${escapeHtml(label)}</th><td align="left" valign="top">${value}</td></tr>`
    ),
    '</table>',
    '',
    '<tg-button-row align="center">',
    `  <tg-button type="callback_data" data="usage_prompt" style="secondary">${escapeHtml(
      t(lang, 'common.back')
    )}</tg-button>`,
    '</tg-button-row>',
  ].join('\n');
}

export function startRichHtml(lang: Lang, miniAppUrl: string): string {
  const steps = [
    t(lang, 'start.step1'),
    t(lang, 'start.step2'),
  ];
  const commands = [
    {
      command: `<code>/watch &lt;channel&gt;</code>`,
      description: escapeHtml(t(lang, 'start.cmdWatch')),
    },
    {
      command: `<code>/open &lt;url&gt;</code>`,
      description: escapeHtml(t(lang, 'start.cmdOpen')),
    },
    {
      command: `<code>/token &lt;auth_token&gt;</code>`,
      description: escapeHtml(t(lang, 'start.cmdToken')),
    },
    {
      command: `<code>/cookie &lt;url&gt; &lt;cookie&gt;</code>`,
      description: escapeHtml(t(lang, 'start.cmdCookie')),
    },
    { command: '<code>/status</code>', description: escapeHtml(t(lang, 'start.cmdStatus')) },
    { command: '<code>/usage</code>', description: escapeHtml(t(lang, 'start.cmdUsage')) },
    { command: '<code>/stop</code>', description: escapeHtml(t(lang, 'start.cmdStop')) },
    {
      command: '<code>/logout</code>',
      description: escapeHtml(t(lang, 'start.cmdLogout')),
    },
  ];

  return [
    '<details>',
    `<summary>${PREMIUM_ROBOT} <b>${escapeHtml(t(lang, 'start.title'))}</b></summary>`,
    `<p>${PREMIUM_PENCIL} ${escapeHtml(t(lang, 'start.intro'))}</p>`,
    '<ul>',
    ...steps.map(
      (step) =>
        `<li><input type="checkbox" checked><p>${escapeHtml(step)}</p></li>`
    ),
    '</ul>',
    '</details>',
    '',
    '<table bordered>',
    `<tr><th colspan="2" align="center" valign="middle">${escapeHtml(
      t(lang, 'start.commandsTitle')
    )}</th></tr>`,
    ...commands.map(
      ({ command, description }) =>
        `<tr><td align="left" valign="middle">${command}</td><td align="left" valign="middle">${description}</td></tr>`
    ),
    `<tr><th colspan="2" align="center" valign="middle"><tg-button type="url" style="success" url="https://github.com/notfitra/telegram-remote-browser-bot">${PREMIUM_SOURCE_CODE} ${escapeHtml(t(lang, 'start.sourceCode'))}</tg-button></th></tr>`,
    '</table>',
    '',
    '<tg-button-row align="center">',
    `  ${miniAppButton(lang, miniAppUrl)}`,
    '</tg-button-row>',
    '<tg-button-row align="center">',
    `  ${languageButton(lang)}`,
    '</tg-button-row>',
  ].join('\n');
}

export function richDemoHtml(lang: Lang, miniAppUrl: string): string {
  return [
    `<b>${escapeHtml(t(lang, 'statusCommand.title'))}</b>`,
    '',
    `<p>${escapeHtml(t(lang, 'start.intro'))}</p>`,
    '<table bordered>',
    `<tr><th align="left" valign="top">${escapeHtml(
      t(lang, 'statusCommand.statusLabel')
    )}</th><td align="left" valign="top"><b>${escapeHtml(
      t(lang, 'status.watching')
    )}</b></td></tr>`,
    `<tr><th align="left" valign="top">${escapeHtml(
      t(lang, 'statusCommand.urlLabel')
    )}</th><td align="left" valign="top"><code>https://example.com</code></td></tr>`,
    '</table>',
    '<details>',
    `<summary>${escapeHtml(t(lang, 'start.step3'))}</summary>`,
    `<p>${escapeHtml(t(lang, 'start.step2'))}</p>`,
    '</details>',
    '',
    '<tg-button-row align="center">',
    `  ${miniAppButton(lang, miniAppUrl)}`,
    `  ${languageButton(lang)}`,
    '</tg-button-row>',
  ].join('\n');
}

export function languageMenuRich(lang: Lang): string {
  const parts: string[] = [
    `<h3>${PREMIUM_LANGUAGE} ${escapeHtml(t(lang, 'lang.title'))}</h3>`,
    `<p>${escapeHtml(t(lang, 'lang.selectPrompt'))}</p>`,
  ];

  for (let i = 0; i < LANG_OPTIONS.length; i += 2) {
    const row = LANG_OPTIONS.slice(i, i + 2)
      .map(
        (option) =>
          `  <tg-button type="callback_data" data="${option.callback}" style="${
            option.code === lang ? 'success' : 'primary'
          }">${escapeHtml(option.flag)} ${escapeHtml(option.label)}</tg-button>`
      )
      .join('\n');
    parts.push(`<tg-button-row align="center">\n${row}\n</tg-button-row>`);
  }

  parts.push(
    '<tg-button-row align="center">\n' +
      `  <tg-button type="callback_data" data="start" style="primary">${escapeHtml(
        t(lang, 'common.back')
      )}</tg-button>\n` +
      '</tg-button-row>'
  );

  return parts.join('\n\n');
}

export function langChangedRich(lang: Lang, option: LanguageOption): string {
  return [
    `<h3>✅ ${escapeHtml(t(lang, 'lang.changed'))}</h3>`,
    `<p>${escapeHtml(
      t(lang, 'lang.nowIn', { language: option.label })
    )}</p>`,
    '',
    '<tg-button-row align="center">',
    `  <tg-button type="callback_data" data="start" style="primary">${escapeHtml(
      t(lang, 'common.back')
    )}</tg-button>`,
    '</tg-button-row>',
  ].join('\n');
}
