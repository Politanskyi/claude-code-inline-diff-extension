import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { chatContainer, chatContainerFromState, CLAUDE_CHAT_CONTAINER } from '../../src/core/layout';
import { chatSectionState } from '../../src/core/layout';
import { visibleChatFromText, liveWalText, ChatLogReader, NEW_CHAT } from '../../src/core/layout';

const custom = (id: string) =>
  `views.customizations{"viewContainerLocations":{"${id}":2},"viewLocations":{"claudeVSCodeSidebarSecondary":"${id}"}}`;

describe('Claude Code chat location', () => {
  it('finds the container the chat was moved to; the newest entry wins', () => {
    const a = 'workbench.views.service.auxiliarybar.ad5a8d1c-375c-47ab-a7f9-dd95822de9b4';
    const b = 'workbench.views.service.auxiliarybar.0000aaaa-1111-2222-3333-444455556666';
    expect(chatContainerFromState('\0junk' + custom(a) + '\0')).toBe(a);
    expect(chatContainerFromState(custom(a) + custom(b))).toBe(b);
    expect(chatContainerFromState('{"viewLocations":{"other":"workbench.x"}}')).toBeNull();
  });

  it('reads the state file and its write-ahead log, defaulting to the extension container', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cid-layout-'));
    const db = path.join(dir, 'state.vscdb');
    expect(chatContainer(db)).toBe(CLAUDE_CHAT_CONTAINER);
    fs.writeFileSync(db, custom('workbench.views.service.auxiliarybar.old'));
    fs.writeFileSync(db + '-wal', custom('workbench.views.service.auxiliarybar.new'));
    expect(chatContainer(db)).toBe('workbench.views.service.auxiliarybar.new');
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('chat shown in the Claude Code panel', () => {
  const rec = (id?: string) =>
    'memento/webviewView.claudeVSCodeSidebarSecondary{"webviewState":"{\\"isFullEditor\\":false' +
    (id ? `,\\"sessionID\\":\\"${id}\\",\\"sessionUpdatedAt\\":17958` : '') +
    '}"}';
  const A = '04e02a8b-2927-45ea-bb46-9d7be0e6645e';
  const B = '9c90cdda-4cb7-47e1-9309-c2b7b564b47d';

  it('reads the session of the last state record', () => {
    expect(visibleChatFromText('xx' + rec(A) + 'yy' + rec(B) + 'zz')).toBe(B);
    expect(visibleChatFromText(rec(A) + rec())).toBeNull(); // a new chat without a session yet
    expect(visibleChatFromText('nothing here')).toBeUndefined();
  });

  it('takes only the current frames of the write-ahead log', () => {
    const page = 512;
    const frame = (salt: number, text: string) => {
      const b = Buffer.alloc(24 + page);
      b.writeUInt32BE(salt, 8);
      b.writeUInt32BE(7, 12);
      b.write(text, 24, 'latin1');
      return b;
    };
    const header = Buffer.alloc(32);
    header.writeUInt32BE(page, 8);
    header.writeUInt32BE(2, 16);
    header.writeUInt32BE(7, 20);
    // After a checkpoint the log restarts: the frame with the old salt behind the new ones is stale.
    const wal = Buffer.concat([header, frame(2, rec(A)), frame(1, rec(B))]);
    expect(visibleChatFromText(liveWalText(wal))).toBe(A);
    expect(liveWalText(Buffer.alloc(10))).toBe('');
  });
});

describe("official extension's log", () => {
  const A = '04e02a8b-2927-45ea-bb46-9d7be0e6645e';
  const B = '9c90cdda-4cb7-47e1-9309-c2b7b564b47d';
  const launch = (ch: string, resume = true) =>
    `x [info] Received message from webview: {"type":"launch_claude","channelId":"${ch}","cwd":"<string>"${resume ? ',"resume":"<string>"' : ''}}\n`;
  const resumed = (id: string) =>
    `x [info] From claude: [DEBUG] FileHistory: No need to copy file history for resuming with same session id: ${id}\n`;
  const attach = (ch: string) => `x [info] From claude: [DEBUG] session.attach: vscode-${ch} on vscode\n`;

  it('tells which chat the panel was attached to', () => {
    const r = new ChatLogReader();
    expect(r.feed(launch('a1') + resumed(A) + attach('a1') + launch('b2') + resumed(B) + attach('b2'))).toBe(B);
    expect(r.feed(attach('a1'))).toBe(A); // back to a chat that is still loaded: no launch, no hook
    expect(r.feed('unrelated line\n')).toBeUndefined();
  });

  it('reads the panel attaching to a channel in the format of Claude Code 2.1.334 and later', () => {
    // Taken from a 2.1.340 log: the panel opens a new chat, switches to two earlier chats, then back and forth.
    const ui = (ch: string) =>
      `2026-12-09 11:15:42.891 [info] Received message from webview: {"type":"request","channelId":"${ch}","requestId":"8dctow1zf9a","request":{"type":"engine_ui_attach","viewport":"<object>"}}\n`;
    const r = new ChatLogReader();
    expect(r.feed(launch('dzqd3tk384d', false) + ui('dzqd3tk384d') + ui('dzqd3tk384d'))).toBe(NEW_CHAT);
    expect(r.feed(launch('zkv0fmodtd') + resumed(A) + ui('zkv0fmodtd') + ui('zkv0fmodtd'))).toBe(A);
    expect(r.feed(launch('7xbmiyg2o8h') + launch('7xbmiyg2o8h') + resumed(B) + ui('7xbmiyg2o8h'))).toBe(B);
    expect(r.feed(ui('zkv0fmodtd'))).toBe(A); // back to a loaded chat: no launch, no hook
    expect(r.feed(ui('7xbmiyg2o8h'))).toBe(B);
    // Other requests of a channel are not an attach.
    expect(
      r.feed(
        'x [info] Received message from webview: {"type":"request","channelId":"zkv0fmodtd","requestId":"a","request":{"type":"engine_ui_render","component":"<string>"}}\n'
      )
    ).toBeUndefined();
  });

  it('knows a chat restored in the background when the panel switches to it later', () => {
    // From a 2.1.335 log: at window load two chats are launched one after the other, the second is shown; the
    // first is attached to two minutes later, when the user switches to it.
    const C = '4157b7c0-e059-4589-8cb7-c0ba2f053515';
    const ui = (ch: string) =>
      `x [info] Received message from webview: {"type":"request","channelId":"${ch}","requestId":"r","request":{"type":"engine_ui_attach","viewport":"<object>"}}\n`;
    const start = (ch: string, id: string) =>
      `x [info] Launching Claude on channel: ${ch}\n` +
      'x [info] Loading config cache by launching Claude (no channel)...\n' +
      'x [info] Spawning Claude with SDK query function - cwd: /p, permission mode: default, version: 2.1.335, /c, resume: undefined\n' +
      `x [info] Spawning Claude with SDK query function - cwd: /p, permission mode: auto, version: 2.1.335, /c, resume: ${id}\n`;
    const r = new ChatLogReader();
    r.feed(launch('pfj9upl0okm') + start('pfj9upl0okm', A) + resumed(A));
    expect(r.feed(launch('qv6m0vzgsui') + start('qv6m0vzgsui', C) + resumed(C) + ui('qv6m0vzgsui'))).toBe(C);
    expect(r.feed(ui('pfj9upl0okm'))).toBe(A);
    // A launch closed before its process started leaves nothing behind.
    r.feed(launch('d7n4l9eljeb') + 'x [info] Launching Claude on channel: d7n4l9eljeb\n');
    expect(r.feed(launch('q5p06thovw') + start('q5p06thovw', B) + ui('q5p06thovw'))).toBe(B);
    expect(r.feed(ui('d7n4l9eljeb'))).toBeUndefined();
  });

  it('learns the session of a new chat from its first prompt, so going back to it later is known', () => {
    // From a 2.1.336 log: a new chat is used, the user goes to another chat and back. A new chat's session id
    // never shows in the log; the hook notes it on the first prompt.
    const N = 'c0eca424-a232-4eef-8de7-6af167629aaf';
    const T = (hms: string) => new Date(`2026-12-04T${hms}`).getTime();
    const ui = (ch: string, hms: string) =>
      `2026-12-04 ${hms} [info] Received message from webview: {"type":"request","channelId":"${ch}","requestId":"r","request":{"type":"engine_ui_attach","viewport":"<object>"}}\n`;
    const spawn = (ch: string, id: string) =>
      `x [info] Launching Claude on channel: ${ch}\nx [info] Spawning Claude with SDK query function - cwd: /p, permission mode: auto, version: 2.1.336, /c, resume: ${id}\n`;
    const r = new ChatLogReader();
    expect(r.feed(launch('3ne0mjsqx18', false) + spawn('3ne0mjsqx18', 'undefined') + ui('3ne0mjsqx18', '18:43:05.000'))).toBe(NEW_CHAT);
    expect(r.learn(N, T('18:43:04.000'))).toBe(false); // a note from before the chat was shown
    expect(r.learn(N, T('18:47:40.000'))).toBe(true);
    expect(r.feed(launch('iju1tqf0vo') + spawn('iju1tqf0vo', A) + ui('iju1tqf0vo', '19:04:20.641'))).toBe(A);
    expect(r.learn(A, T('19:05:00.000'))).toBe(false); // a known chat's own note teaches nothing
    expect(r.feed(ui('3ne0mjsqx18', '19:07:15.637'))).toBe(N);
    // A new chat gone back to before anything was written in it is a new chat.
    expect(r.feed(launch('k2', false) + spawn('k2', 'undefined') + ui('k2', '19:20:00.000') + ui('iju1tqf0vo', '19:20:05.000'))).toBe(A);
    expect(r.feed(ui('k2', '19:21:00.000'))).toBe(NEW_CHAT);
    expect(r.learn(N, T('19:22:00.000'))).toBe(false); // that session belongs to another channel
    // A closed channel is not on screen: a later note is not its session.
    r.feed(launch('k3', false) + spawn('k3', 'undefined') + ui('k3', '19:30:00.000') + 'x [info] Closing Claude on channel: k3\n');
    expect(r.learn('11111111-2222-3333-4444-555555555555', T('19:31:00.000'))).toBe(false);
  });

  it("does not take the extension's own launch between a channel's launch and its process for a new chat", () => {
    const r = new ChatLogReader();
    const ui = (ch: string) =>
      `x [info] Received message from webview: {"type":"request","channelId":"${ch}","requestId":"r","request":{"type":"engine_ui_attach","viewport":"<object>"}}\n`;
    r.feed(
      launch('a1') +
        'x [info] Launching Claude on channel: a1\n' +
        'x [info] Loading config cache by launching Claude (no channel)...\n' +
        'x [info] Spawning Claude with SDK query function - cwd: /p, permission mode: default, version: 2.1.340, /c, resume: undefined\n' +
        `x [info] Spawning Claude with SDK query function - cwd: /p, permission mode: auto, version: 2.1.340, /c, resume: ${A}\n`
    );
    expect(r.feed(ui('a1'))).toBe(A);
  });

  it('ties a chat to its channel when the launch line was left in the previous log file', () => {
    const r = new ChatLogReader();
    expect(r.feed(resumed(A) + attach('a1'))).toBe(A);
    expect(r.feed(launch('b2') + resumed(B) + attach('b2') + attach('a1'))).toBe(A);
  });

  it('reports a Stop pressed in the panel with the chat it was pressed in', () => {
    const stop = (c: string) =>
      `2026-11-28 22:05:07.475 [info] Received message from webview: {"type":"interrupt_claude","channelId":"${c}"}\n`;
    const r = new ChatLogReader();
    r.feed(launch('a1') + resumed(A) + attach('a1') + stop('a1') + stop('zz'));
    expect(r.interrupts).toEqual([
      { sessionId: A, at: new Date(2026, 10, 28, 22, 5, 7, 475).getTime() },
      { sessionId: null, at: new Date(2026, 10, 28, 22, 5, 7, 475).getTime() },
    ]);
    r.feed('unrelated line\n');
    expect(r.interrupts).toEqual([]);
  });

  it('does not take a new chat for the next resumed one, and waits for whole lines', () => {
    const r = new ChatLogReader();
    expect(r.feed(launch('n1', false) + attach('n1'))).toBe(NEW_CHAT);
    r.feed(launch('a1') + resumed(A));
    expect(r.feed(attach('n1'))).toBeUndefined();
    const line = attach('a1');
    expect(r.feed(line.slice(0, 20))).toBeUndefined();
    expect(r.feed(line.slice(20))).toBe(A);
  });
});

describe('chat section left collapsed in a new workspace', () => {
  const c = 'workbench.views.service.auxiliarybar.ad5a8d1c-375c-47ab-a7f9-dd95822de9b4';
  const state = (chat: object) => ({
    [c + '.state']: JSON.stringify({ claudeVSCodeSidebarSecondary: chat, 'claudeInlineDiff.changes': { collapsed: true } }),
  });
  const fresh = state({ collapsed: true, isHidden: true });
  const active = { 'workbench.auxiliarybar.activepanelid': c };

  it('expands when the chat tab is on screen and the section was never opened', () => {
    expect(chatSectionState({ ...fresh, ...active }, c)).toBe('expand');
    expect(chatSectionState(active, c)).toBe('expand'); // nothing saved yet: the default is collapsed
  });
  it('waits while another tab is on screen or the side bar is hidden', () => {
    expect(chatSectionState({ ...fresh, 'workbench.auxiliarybar.activepanelid': 'workbench.panel.aichat.f704' }, c)).toBe('wait');
    expect(chatSectionState({ ...fresh, ...active, 'workbench.auxiliaryBar.hidden': 'true' }, c)).toBe('wait');
    expect(chatSectionState(fresh, c)).toBe('wait');
  });
  it('leaves an open section alone; a never-opened one is saved with the height of its title', () => {
    expect(chatSectionState({ ...state({ collapsed: false, isHidden: true, size: 1001 }), ...active }, c)).toBe('done');
    expect(chatSectionState({ ...state({ collapsed: true, isHidden: true, size: 22 }), ...active }, c)).toBe('expand');
  });
});
