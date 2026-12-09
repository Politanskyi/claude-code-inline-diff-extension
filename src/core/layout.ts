// Where the Claude Code chat lives in the window, so the Claude Changes list can sit right under it
// (like the file list under Cursor's agent chat).
//
// The chat is the view `claudeVSCodeSidebarSecondary` of the official extension. By default it is in
// the container `claude-sidebar-secondary`, but editors move it: Cursor, for one, puts it in a
// generated auxiliary-bar container. The editor keeps that in its global state (`views.customizations`
// → `viewLocations`), a SQLite file with no API. The JSON is stored as plain text, so a scan of the
// file (and its write-ahead log, which holds the newest pages) finds it without an SQLite library.

import * as fs from 'fs';

export const CLAUDE_CHAT_VIEW = 'claudeVSCodeSidebarSecondary';
export const CLAUDE_CHAT_CONTAINER = 'workbench.view.extension.claude-sidebar-secondary';

/** The container id the chat view was moved to, from raw state text; the last match is the newest. */
export function chatContainerFromState(text: string): string | null {
  const re = new RegExp(`"${CLAUDE_CHAT_VIEW}"\\s*:\\s*"(workbench\\.[\\w.\\-]+)"`, 'g');
  let found: string | null = null;
  for (let m = re.exec(text); m; m = re.exec(text)) found = m[1];
  return found;
}

/** The chat's container from the editor's global `state.vscdb`, or the default one. */
export function chatContainer(stateDb: string): string {
  // The stored value itself where the runtime can read the database; the raw text below can miss it (a long
  // value is split over pages) or find an outdated copy.
  try {
    const custom = storedValues(stateDb, ['views.customizations'])?.['views.customizations'];
    const to = custom && JSON.parse(custom).viewLocations?.[CLAUDE_CHAT_VIEW];
    if (typeof to === 'string' && to) return to;
    if (custom) return CLAUDE_CHAT_CONTAINER;
  } catch {
    /* fall back to the raw text */
  }
  let text = '';
  for (const f of [stateDb, stateDb + '-wal']) {
    try {
      text += fs.readFileSync(f).toString('latin1');
    } catch {
      /* missing */
    }
  }
  return chatContainerFromState(text) || CLAUDE_CHAT_CONTAINER;
}

// ---------- the chat shown in the Claude Code panel ----------
//
// The official extension keeps the session its sidebar shows only in the webview's own state, which the editor
// writes to the workspace's `state.vscdb` (key `memento/webviewView.<view id>`) when it flushes its state: up to
// a minute after a switch. Switching back to a chat that is still loaded fires no hook, so this is the only sign.

const CHAT_STATE_RE = /memento\/webviewView\.claudeVSCodeSidebar(?:Secondary)?\{"webviewState":"\{((?:[^"\\]|\\.)*)\}"/g;

/** The session id in the last state record of `text`: a string, null (a record without a session), undefined (no record). */
export function visibleChatFromText(text: string): string | null | undefined {
  let found: string | null | undefined;
  CHAT_STATE_RE.lastIndex = 0;
  for (let m = CHAT_STATE_RE.exec(text); m; m = CHAT_STATE_RE.exec(text)) {
    const id = /\\"sessionID\\":\\"([0-9a-fA-F-]{8,64})\\"/.exec(m[1]);
    found = id ? id[1] : null;
  }
  return found;
}

/**
 * The frames of a write-ahead log that are current: after a checkpoint the log is rewritten from its start and
 * older frames stay behind them in the file, told apart by the salt in the header.
 */
export function liveWalText(wal: Buffer): string {
  if (wal.length < 32) return '';
  const pageSize = wal.readUInt32BE(8) || 65536;
  const salt = wal.subarray(16, 24);
  let end = 32;
  while (end + 24 + pageSize <= wal.length && wal.subarray(end + 8, end + 16).equals(salt)) end += 24 + pageSize;
  return wal.subarray(32, end).toString('latin1');
}

/** The chat the Claude Code sidebar shows, as last written to this workspace's state; undefined when unknown. */
export function visibleChat(stateDb: string): string | null | undefined {
  try {
    const fromWal = visibleChatFromText(liveWalText(fs.readFileSync(stateDb + '-wal')));
    if (fromWal !== undefined) return fromWal;
  } catch {
    /* no log */
  }
  try {
    return visibleChatFromText(fs.readFileSync(stateDb).toString('latin1'));
  } catch {
    return undefined;
  }
}

// ---------- the chat section left collapsed in a new workspace ----------
//
// Section states are kept per workspace. In a workspace opened for the first time the editor starts every
// section of a tab that holds more than one collapsed, so with our list under the chat the chat itself is closed.

/** Values of a workspace's `state.vscdb`, read with the runtime's own SQLite; null where that is missing or fails. */
/** Why the last storedValues call returned null. */
export let storedValuesError = '';

export function storedValues(stateDb: string, keys: string[]): Record<string, string> | null {
  let db: any;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(stateDb, { readOnly: true });
    const out: Record<string, string> = {};
    const q = db.prepare('SELECT value FROM ItemTable WHERE key = ?');
    for (const k of keys) {
      const row = q.get(k);
      if (row && typeof row.value === 'string') out[k] = row.value;
    }
    return out;
  } catch (e: any) {
    storedValuesError = String(e?.message || e);
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      /* not open */
    }
  }
}

export const AUX_ACTIVE_KEY = 'workbench.auxiliarybar.activepanelid';
export const AUX_HIDDEN_KEY = 'workbench.auxiliaryBar.hidden';

/**
 * What to do about the chat section, from a workspace's stored values: 'expand' when the chat's tab is the one on
 * screen and its section is collapsed, 'done' when it is open, 'wait' otherwise. (Whether the user collapsed it
 * or it never was open cannot be told from the state: the caller acts once per workspace.)
 */
export function chatSectionState(values: Record<string, string>, container: string): 'expand' | 'done' | 'wait' {
  let own: { collapsed?: boolean } | undefined;
  try {
    own = JSON.parse(values[container + '.state'] || '{}')[CLAUDE_CHAT_VIEW];
  } catch {
    /* unreadable: as if nothing was saved */
  }
  // A saved size says nothing: a section that was never opened is saved with the height of its title.
  if (own?.collapsed === false) return 'done';
  if (values[AUX_HIDDEN_KEY] === 'true') return 'wait';
  return values[AUX_ACTIVE_KEY] === container ? 'expand' : 'wait';
}

/** chatSectionState of a workspace's `state.vscdb`; 'wait' when it cannot be read. */
export function chatSection(stateDb: string, container: string): 'expand' | 'done' | 'wait' {
  const values = storedValues(stateDb, [container + '.state', AUX_ACTIVE_KEY, AUX_HIDDEN_KEY]);
  return values ? chatSectionState(values, container) : 'wait';
}

// ---------- the official extension's log ----------
//
// Switching the panel to a chat whose process is still loaded is only an "attach" inside the official extension:
// no hook fires. Its log says so at once — `"channelId":"<channel>",…"request":{"type":"engine_ui_attach"` from
// 2.1.334 on, `session.attach: vscode-<channel> on` before — and which session a channel runs follows from the
// lines of its launch. Best effort: the log's wording is not an interface.

/** What `ChatLogReader.feed` returns for a chat that was just started (it has no session id in the log). */
export const NEW_CHAT = '(new chat)';

/** The local time a log line starts with ("2026-11-28 22:05:07.475 [info] …"), in ms; null when it has none. */
function lineTime(line: string): number | null {
  const time = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d\.\d{3})/.exec(line);
  const at = time ? new Date(time[1] + 'T' + time[2]).getTime() : NaN;
  return Number.isFinite(at) ? at : null;
}

export class ChatLogReader {
  private readonly channels = new Map<string, string>();
  /** Channels whose process started a new chat: its session id never shows in the log (see learn). */
  private readonly fresh = new Set<string>();
  /** The channel the panel attached to last, and when. */
  private attached: { channel: string; at: number | null } | null = null;
  private lastLaunch: string | null = null;
  private lastResume: string | null = null;
  private resumed = false;
  /** The channel launched last whose process has not started yet (see feed). */
  private spawning: string | null = null;
  /** The extension's own launches without a channel whose process has not started yet. */
  private loading = 0;
  private rest = '';
  /**
   * Chats the user stopped (Stop in the panel) in the text fed last: the session (null when it is not known) and
   * the time the log gives for it (ms; null when the line has none).
   */
  interrupts: { sessionId: string | null; at: number | null }[] = [];

  /** Feeds new log text; returns the session the panel was attached to last in it (if that is known). */
  feed(text: string): string | undefined {
    const lines = (this.rest + text).split('\n');
    this.rest = lines.pop() || '';
    let shown: string | undefined;
    this.interrupts = [];
    for (const line of lines) {
      const stop = /"type":"interrupt_claude","channelId":"([\w-]+)"/.exec(line);
      if (stop) {
        this.interrupts.push({ sessionId: this.channels.get(stop[1]) ?? null, at: lineTime(line) });
        continue;
      }
      let m = /"type":"launch_claude","channelId":"([\w-]+)"/.exec(line);
      if (m) {
        this.lastLaunch = m[1];
        this.lastResume = null;
        this.resumed = line.includes('"resume":');
        continue;
      }
      // The channel's process starts right after its launch and names the chat it resumes: `Launching Claude on
      // channel: X`, then `Spawning Claude … resume: <session>` (`resume: undefined` for a new chat). The extension's
      // own launches without a channel never resume. This ties a chat restored in the background to its channel
      // too, which the panel attaches to only when the user switches to it, long after other chats were launched.
      m = /Launching Claude on channel: ([\w-]+)/.exec(line);
      if (m) {
        this.spawning = m[1];
        continue;
      }
      // A closed channel is on screen no more (a reload closes them all): nothing is learned for it.
      m = /Closing Claude on channel: ([\w-]+)/.exec(line);
      if (m) {
        if (this.attached?.channel === m[1]) this.attached = null;
        continue;
      }
      if (line.includes('Loading config cache by launching Claude')) {
        this.loading++;
        continue;
      }
      m = /Spawning Claude\b.*\bresume: ([0-9a-fA-F-]{36}|undefined)\b/.exec(line);
      if (m) {
        // `undefined` is a new chat, or one of the extension's own launches without a channel, which can start
        // between a channel's launch and its process.
        if (m[1] !== 'undefined') {
          if (this.spawning) this.channels.set(this.spawning, m[1]);
          this.spawning = null;
        } else if (this.loading > 0) this.loading--;
        else if (this.spawning) {
          this.fresh.add(this.spawning);
          this.spawning = null;
        }
        continue;
      }
      // A resumed chat names its session, and the panel attaches to its channel right after (before 2.1.334 the
      // only tie; still the one when the launch was left in the previous log file).
      m = /resuming with same session id: ([0-9a-fA-F-]{8,64})/.exec(line);
      if (m) {
        this.lastResume = m[1];
        continue;
      }
      m =
        /"channelId":"([\w-]+)"[^{}]*"request":\{"type":"engine_ui_attach"/.exec(line) ?? /session\.attach: vscode-([\w-]+) on/.exec(line);
      if (!m) continue;
      // The launch line may be missing (the log rolls over to a new file): then the attach alone ties them.
      if (!this.channels.has(m[1]) && this.lastResume && (this.lastLaunch === null || this.lastLaunch === m[1])) {
        this.channels.set(m[1], this.lastResume);
        this.lastResume = null;
      }
      this.attached = { channel: m[1], at: lineTime(line) };
      // A launch without a resume, then the attach to its channel: a new chat is on screen. So is a new chat
      // gone back to before its session is known.
      shown = this.channels.get(m[1]) ?? ((this.lastLaunch === m[1] && !this.resumed) || this.fresh.has(m[1]) ? NEW_CHAT : undefined);
    }
    return shown;
  }

  /**
   * The hook noted a prompt in `sessionId` at `at` (ms). When the panel shows a new chat whose session is not
   * known yet and the prompt came after it was shown, that is its session: going back to that chat later is then
   * known too (a new chat's session id never shows in the log). A session that already has a channel is another
   * chat (a prompt from the CLI, or the note of a switch). Returns true when it learned something.
   */
  learn(sessionId: string, at: number): boolean {
    const a = this.attached;
    if (!a || this.channels.has(a.channel) || !this.fresh.has(a.channel) || a.at === null || at <= a.at) return false;
    for (const s of this.channels.values()) if (s === sessionId) return false;
    this.channels.set(a.channel, sessionId);
    return true;
  }
}
