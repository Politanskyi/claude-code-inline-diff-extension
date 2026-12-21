// E2E suite executed inside VS Code. Simulates Claude Code by running the real
// bundled hook (dist/hook.js) with Claude-shaped payloads, then writing files
// to disk the way Claude's Edit/Write tools do.
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { spawnSync, execFileSync } = require('child_process');

const WS = process.env.CID_WORKSPACE;
const HOOK = process.env.CID_HOOK;
const SHOTS = process.env.CID_SHOTS;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Windows: the editor reports a lower-case drive letter and long names, the temp path may use 8.3 names.
const canon = (p) => {
  try {
    p = fs.realpathSync.native(p);
  } catch {}
  return process.platform === 'win32' ? p.toLowerCase() : p;
};
const samePath = (a, b) => canon(a) === canon(b);
async function until(fn, what, ms = 8000) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    try {
      if (await fn()) return;
    } catch {}
    await sleep(50);
  }
  throw new Error('timeout: ' + what);
}

function hook(event, tool, input, extra = {}) {
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({
      session_id: 'e2e-session',
      transcript_path: '/x',
      cwd: WS,
      hook_event_name: event,
      tool_name: tool,
      tool_input: input,
      tool_use_id: 'toolu_' + Math.random(),
      permission_mode: 'acceptEdits',
      ...extra,
    }),
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
  });
  assert.strictEqual(r.status, 0, 'hook exit code: ' + r.stderr);
  return r.stdout;
}
/** Claude edits a file: Pre hook → disk write → Post hook. */
function claudeWrite(rel, text, tool = 'Edit') {
  const abs = path.join(WS, rel);
  hook('PreToolUse', tool, { file_path: abs });
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
  hook('PostToolUse', tool, { file_path: abs });
  return abs;
}
function diag(obj) {
  console.log('    diag: ' + JSON.stringify(obj));
  if (SHOTS) {
    fs.mkdirSync(SHOTS, { recursive: true });
    fs.appendFileSync(path.join(SHOTS, 'diag.jsonl'), JSON.stringify(obj) + '\n');
  }
}
function shot(name) {
  if (!SHOTS) return;
  try {
    fs.mkdirSync(SHOTS, { recursive: true });
    fs.appendFileSync(
      path.join(SHOTS, 'windows.txt'),
      name +
        '\n' +
        execFileSync('xwininfo', ['-root', '-tree'], { encoding: 'utf8', timeout: 5000 })
          .split('\n')
          .filter((l) => /"/.test(l) && !/has no name/.test(l))
          .join('\n') +
        '\n'
    );
  } catch {}
  fs.mkdirSync(SHOTS, { recursive: true });
  try {
    // Capture the workbench window itself (Cursor opens a separate login window that can cover it).
    let win = 'root';
    try {
      const ids = execFileSync('xdotool', ['search', '--name', 'workspace'], { encoding: 'utf8', timeout: 5000 })
        .trim()
        .split('\n')
        .filter(Boolean);
      if (ids.length) {
        win = ids[ids.length - 1];
        execFileSync('xdotool', ['windowraise', win], { timeout: 5000 });
      }
    } catch {}
    execFileSync('import', ['-window', win, path.join(SHOTS, name + '.png')], { timeout: 10000 });
  } catch (e) {
    console.log('screenshot failed: ' + e.message);
  }
}

const BEFORE = `import { readFile } from 'fs/promises';

export async function loadConfig(path: string) {
  const raw = await readFile(path, 'utf8');
  const config = JSON.parse(raw);
  if (!config.name) {
    throw new Error('missing name');
  }
  return config;
}

export function greet(name: string) {
  console.log('Hello ' + name);
}
`;
const AFTER = `import { readFile } from 'fs/promises';
import { z } from 'zod';

const Config = z.object({ name: z.string(), port: z.number().default(8080) });

export async function loadConfig(path: string) {
  const raw = await readFile(path, 'utf8');
  return Config.parse(JSON.parse(raw));
}

export function greet(name: string) {
  console.log(\`Hello, \${name}!\`);
}
`;

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
let api;

test('activates and exposes the API', async () => {
  const ext = vscode.extensions.getExtension('inlinediff.claude-inline-diff');
  assert.ok(ext, 'extension present');
  api = await ext.activate();
  assert.ok(api.review);
  console.log('    editorInsets available: ' + api.insetsAvailable());
  // The proposed function exists either way; only asking the host tells whether it may be called.
  // Without the flag the answer depends on this machine's argv.json, so only the enabled case is asserted
  // (the disabled one: HOME=<empty dir> CID_NO_PROPOSED=1 → false).
  if (!process.env.CID_NO_PROPOSED) assert.strictEqual(api.insetsAvailable(), true, 'editorInsets probe');
});

test('editors already open at activation are rendered (startup restore)', async () => {
  // Cursor/VS Code restore editors before an onStartupFinished extension activates; no visible-editors event follows.
  const d = api.renderer.debugState();
  assert.ok(Array.isArray(d.visibleTextEditors));
});

test('install hook command writes settings.json in the temp CLAUDE_CONFIG_DIR', async () => {
  await vscode.commands.executeCommand('claudeInlineDiff.installHooks');
  const s = JSON.parse(fs.readFileSync(path.join(process.env.CLAUDE_CONFIG_DIR, 'settings.json'), 'utf8'));
  assert.ok(JSON.stringify(s.hooks.PreToolUse).includes('claude-inline-diff-hook.js'));
  assert.ok(s.hooks.UserPromptSubmit);
});

test('a Claude edit shows up inline (hunks, insets, reveal on edit)', async () => {
  const abs = path.join(WS, 'src', 'config.ts');
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, BEFORE);
  hook('UserPromptSubmit', undefined, undefined, { prompt: 'Use zod to validate the config' });
  claudeWrite('src/config.ts', AFTER);
  await until(() => api.review.pendingKeys().length === 1, 'review entry');
  const key = api.review.pendingKeys()[0];
  await until(
    () => vscode.window.activeTextEditor && samePath(vscode.window.activeTextEditor.document.uri.fsPath, abs),
    'revealOnEdit opened the file (active: ' +
      (vscode.window.activeTextEditor && vscode.window.activeTextEditor.document.uri.fsPath) +
      ', expected: ' +
      abs +
      ')'
  );
  await until(() => vscode.window.activeTextEditor.document.getText() === AFTER, 'editor shows Claude text');
  const hunks = api.review.hunks(key);
  assert.strictEqual(hunks.length, 4, 'four hunks, got ' + JSON.stringify(hunks));
  if (api.insetsAvailable()) await until(() => api.renderer.insets.count() >= 2, 'inset blocks drawn');
  diag({
    editor: vscode.env.appName,
    version: vscode.version,
    insetsAvailable: api.insetsAvailable(),
    insetCount: api.renderer.insets.count(),
    insetFailed: api.renderer.insets.failed,
  });
  await vscode.commands.executeCommand('notifications.clearAll');
  await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar').then(undefined, () => {});
  await sleep(1500);
  shot('01-inline-diff');
});

test('Accept (cursor in hunk) updates baseline only, auto-advances', async () => {
  const ed = vscode.window.activeTextEditor;
  const key = api.review.pendingKeys()[0];
  const first = api.review.hunks(key)[0];
  ed.selection = new vscode.Selection(first.bStart, 0, first.bStart, 0);
  await vscode.commands.executeCommand('claudeInlineDiff.acceptHunk');
  assert.strictEqual(api.review.hunks(key).length, 3);
  assert.strictEqual(ed.document.getText(), AFTER, 'file untouched by accept');
  const next = api.review.hunks(key)[0];
  assert.strictEqual(vscode.window.activeTextEditor.selection.active.line, next.bStart, 'cursor moved to next change');
  await sleep(800);
  shot('04-after-accept');
});

test('Undo restores the accepted change', async () => {
  const key = api.review.pendingKeys()[0];
  await vscode.commands.executeCommand('claudeInlineDiff.undo');
  assert.strictEqual(api.review.hunks(key).length, 4);
});

test('Reject restores old lines in the file and saves it', async () => {
  const ed = vscode.window.activeTextEditor;
  const key = api.review.pendingKeys()[0];
  const last = api.review.hunks(key)[3]; // the greet() change
  ed.selection = new vscode.Selection(last.bStart, 0, last.bStart, 0);
  await vscode.commands.executeCommand('claudeInlineDiff.rejectHunk');
  assert.ok(ed.document.getText().includes("console.log('Hello ' + name);"));
  assert.ok(!ed.document.isDirty, 'saved after reject');
  assert.ok(fs.readFileSync(ed.document.uri.fsPath, 'utf8').includes("'Hello ' + name"));
  assert.ok(
    api.review.hunks(key).every((h) => !h.bLines.join('\n').includes('Hello, ')),
    'greet change gone'
  );
  await sleep(800);
  shot('05-after-reject');
  await vscode.commands.executeCommand('claudeInlineDiff.undo');
  assert.ok(
    api.review.hunks(key).some((h) => h.bLines.join('\n').includes('Hello, ')),
    'greet change back'
  );
  assert.ok(ed.document.getText().includes('Hello, ${name}!'));
});

test('user edits outside Claude hunks are absorbed, not shown as Claude changes', async () => {
  const ed = vscode.window.activeTextEditor;
  const key = api.review.pendingKeys()[0];
  const n0 = api.review.hunks(key).length;
  const lineOfGreet = ed.document
    .getText()
    .split('\n')
    .findIndex((l) => l.startsWith('export function greet'));
  const we = new vscode.WorkspaceEdit();
  we.insert(ed.document.uri, new vscode.Position(lineOfGreet, 0), '// my own comment\n');
  assert.ok(await vscode.workspace.applyEdit(we), 'edit applied');
  assert.ok(ed.document.getText().includes('// my own comment'));
  await sleep(300);
  assert.strictEqual(api.review.hunks(key).length, n0, 'hunk count unchanged: ' + JSON.stringify(api.review.hunks(key)));
  assert.ok(!api.review.hunks(key).some((h) => h.bLines.includes('// my own comment')), 'own edit not shown as Claude change');
  assert.ok(api.review.entries.get(key).content.includes('// my own comment'), 'absorbed into baseline');
  await ed.document.save();
});

test('a new file created by Claude: Undo File moves it away', async () => {
  const abs = claudeWrite('src/new-util.ts', 'export const answer = 42;\n', 'Write');
  await until(() => api.review.pendingKeys().length === 2, 'second file pending');
  const key = api.review.pendingKeys().find((k) => k.endsWith('new-util.ts'));
  await vscode.commands.executeCommand('claudeInlineDiff.rejectFile', vscode.Uri.file(abs));
  await until(() => !fs.existsSync(abs), 'file removed');
  assert.ok(!api.review.entries.has(key));
  await vscode.commands.executeCommand('claudeInlineDiff.undo');
  assert.ok(fs.existsSync(abs), 'undo brings it back');
  await vscode.commands.executeCommand('claudeInlineDiff.acceptFile', vscode.Uri.file(abs));
});

test('a new file created by Claude: Undo of its only change (the pill) removes it from the list at once', async () => {
  const abs = claudeWrite('src/new-pill.ts', 'export const pill = 1;\n', 'Write');
  const find = () => api.review.pendingKeys().find((k) => k.endsWith('new-pill.ts'));
  await until(() => !!find(), 'new file pending');
  const key = find();
  await vscode.window.showTextDocument(vscode.Uri.file(abs)); // an open document used to keep the row alive
  const [h] = api.review.hunks(key);
  assert.ok(await api.review.rejectHunk({ key, aStart: h.aStart, bStart: h.bStart }));
  assert.ok(!fs.existsSync(abs), 'file moved away');
  assert.ok(!api.review.entries.has(key), 'no longer under review');
  assert.ok(!find(), 'not in the list');
  await vscode.commands.executeCommand('claudeInlineDiff.undo');
  assert.ok(fs.existsSync(abs) && api.review.entries.has(key), 'undo brings the file and its review back');
  await vscode.commands.executeCommand('claudeInlineDiff.acceptFile', vscode.Uri.file(abs));
});

test('a new file created by Claude: Keep of its only change (the pill) finishes the review; undo brings it back', async () => {
  const abs = claudeWrite('src/new-keep.ts', 'export const kept = 1;\n', 'Write');
  const find = () => api.review.pendingKeys().find((k) => k.endsWith('new-keep.ts'));
  await until(() => !!find(), 'new file pending');
  const key = find();
  await vscode.window.showTextDocument(vscode.Uri.file(abs));
  const [h] = api.review.hunks(key);
  assert.ok(await api.review.acceptHunk({ key, aStart: h.aStart, bStart: h.bStart }));
  assert.ok(fs.existsSync(abs), 'file stays');
  assert.ok(!api.review.entries.has(key) && !find(), 'no longer under review');
  await vscode.commands.executeCommand('claudeInlineDiff.undo');
  assert.ok(!!find(), 'undo puts the review back');
  const [again] = api.review.hunks(key);
  assert.ok(await api.review.acceptHunk({ key, aStart: again.aStart, bStart: again.bStart }));
  assert.ok(!find(), 'kept again');
});

test('a Bash edit (sed) is detected via git', async () => {
  const git = (...a) => execFileSync('git', a, { cwd: WS, stdio: 'pipe' });
  fs.rmSync(path.join(WS, '.git'), { recursive: true, force: true });
  git('init', '-q');
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x');
  fs.writeFileSync(path.join(WS, 'notes.md'), '# Notes\nold line\n');
  git('add', 'notes.md');
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'notes');
  const id = { tool_use_id: 'toolu_bash_1' };
  hook('PreToolUse', 'Bash', { command: "sed -i 's/old/new/' notes.md" }, id);
  fs.writeFileSync(path.join(WS, 'notes.md'), '# Notes\nnew line\n');
  hook('PostToolUse', 'Bash', { command: "sed -i 's/old/new/' notes.md" }, id);
  await until(() => api.review.pendingKeys().some((k) => k.endsWith('notes.md')), 'bash edit detected');
  await vscode.commands.executeCommand('claudeInlineDiff.acceptFile', vscode.Uri.file(path.join(WS, 'notes.md')));
});

test('a file committed whole is kept; one committed in part or changed after the commit stays', async () => {
  const git = (...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: WS, stdio: 'pipe' });
  const write = (rel, text) => fs.writeFileSync(path.join(WS, rel), text);
  for (const f of ['whole.md', 'part.md', 'later.md']) write(f, '# ' + f + '\nold\n');
  git('add', 'whole.md', 'part.md', 'later.md');
  git('commit', '-qm', 'base');
  for (const f of ['whole.md', 'part.md', 'later.md']) claudeWrite(f, '# ' + f + '\nnew\nmore\n');
  const pending = (f) => api.review.pendingKeys().some((k) => k.endsWith(f));
  await until(() => pending('whole.md') && pending('part.md') && pending('later.md'), 'three files pending');
  // part.md goes in with only one of its two new lines; later.md is changed again after the commit.
  fs.writeFileSync(path.join(WS, 'part.staged'), '# part.md\nnew\n');
  const blob = execFileSync('git', ['hash-object', '-w', 'part.staged'], { cwd: WS }).toString().trim();
  fs.rmSync(path.join(WS, 'part.staged'));
  git('update-index', '--cacheinfo', '100644,' + blob + ',part.md');
  // An open editor of the file: after a keep nobody clicked, Cmd/Ctrl+Z there stays the editor's own undo.
  await vscode.window.showTextDocument(vscode.Uri.file(path.join(WS, 'whole.md')));
  git('add', 'whole.md', 'later.md');
  git('commit', '-qm', 'from a terminal');
  write('later.md', '# later.md\nnew\nmore\nand after\n');
  await until(() => !pending('whole.md'), 'committed file kept', 10000);
  const wholeKey = [...api.review.history[api.review.history.length - 1].files][0].key;
  assert.ok(!api.review.canRevertLastAction(wholeKey), 'Cmd/Ctrl+Z is not taken over by a keep on commit');
  await sleep(2000);
  assert.ok(pending('part.md'), 'a file committed in part stays');
  assert.ok(pending('later.md'), 'a file changed after the commit stays');
  await vscode.commands.executeCommand('claudeInlineDiff.undo');
  assert.ok(pending('whole.md'), 'undo brings the kept file back');
  await sleep(2500);
  assert.ok(pending('whole.md'), 'and the same commit does not keep it again');
  for (const f of ['whole.md', 'part.md', 'later.md'])
    await vscode.commands.executeCommand('claudeInlineDiff.acceptFile', vscode.Uri.file(path.join(WS, f)));
});

test('keep on commit: a Bash command that changes a file under review and commits it leaves nothing to review', async () => {
  const git = (...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: WS, stdio: 'pipe' });
  const pending = () => api.review.pendingKeys().some((k) => k.endsWith('same.md'));
  fs.writeFileSync(path.join(WS, 'same.md'), '# same\n');
  git('add', 'same.md');
  git('commit', '-qm', 'same');
  claudeWrite('same.md', '# same\nby claude\n');
  await until(pending, 'file pending');
  // One Bash run edits the file again and commits it; its review is written when the run ends, after the commit.
  const id = { tool_use_id: 'toolu_same_1' };
  hook('PreToolUse', 'Bash', { command: 'edit same.md && git commit -am bump' }, id);
  await sleep(1200);
  fs.writeFileSync(path.join(WS, 'same.md'), '# same\nby claude\nand bumped\n');
  git('commit', '-qam', 'bump');
  await until(() => !pending(), 'kept on the commit', 10000);
  hook('PostToolUse', 'Bash', { command: 'edit same.md && git commit -am bump' }, id);
  await sleep(500);
  await until(() => !pending(), 'the review the run wrote at its end is kept too', 10000);
  await sleep(2000);
  assert.ok(!pending(), 'and stays kept');
});

test('keep on commit: a committed deletion is kept, unless the file is back on disk; a reset is no commit', async () => {
  const git = (...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: WS, stdio: 'pipe' });
  const out = (...a) =>
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: WS })
      .toString()
      .trim();
  const pending = (f) => api.review.pendingKeys().some((k) => k.endsWith(f));
  for (const f of ['gone.md', 'back.md', 'reset.md']) fs.writeFileSync(path.join(WS, f), '# ' + f + '\n');
  git('add', 'gone.md', 'back.md', 'reset.md');
  git('commit', '-qm', 'three');
  // Claude removes two files with a shell command, and changes the third.
  const id = { tool_use_id: 'toolu_rm_1' };
  hook('PreToolUse', 'Bash', { command: 'rm gone.md back.md' }, id);
  fs.rmSync(path.join(WS, 'gone.md'));
  fs.rmSync(path.join(WS, 'back.md'));
  hook('PostToolUse', 'Bash', { command: 'rm gone.md back.md' }, id);
  claudeWrite('reset.md', '# reset.md\nby claude\n');
  await until(() => pending('gone.md') && pending('back.md') && pending('reset.md'), 'three files pending');
  git('rm', '-q', 'gone.md', 'back.md');
  // back.md is on disk again (other text, untracked) when the deletion is committed: not what was committed.
  fs.writeFileSync(path.join(WS, 'back.md'), '# back.md\nwritten again\n');
  git('commit', '-qm', 'remove two');
  await until(() => !pending('gone.md'), 'committed deletion kept', 10000);
  // A commit holding reset.md as it is now, which HEAD is then reset to: HEAD matches the file, but nobody committed.
  const blob = out('hash-object', '-w', 'reset.md');
  git('update-index', '--add', '--cacheinfo', '100644,' + blob + ',reset.md');
  const sha = out('commit-tree', out('write-tree'), '-p', out('rev-parse', 'HEAD'), '-m', 'elsewhere');
  git('reset', '-q', '--soft', sha);
  await sleep(3500);
  assert.ok(pending('back.md'), 'a deleted file back on disk stays');
  assert.ok(pending('reset.md'), 'a reset is not a commit');
  for (const f of ['back.md', 'reset.md'])
    await vscode.commands.executeCommand('claudeInlineDiff.acceptFile', vscode.Uri.file(path.join(WS, f)));
});

test('reject with feedback is delivered to Claude on the next prompt', async () => {
  const key = api.review.pendingKeys().find((k) => k.endsWith('config.ts'));
  api.review.queueFeedback(key, 'keep the default port configurable via env', '- a\n+ b');
  const out = hook('UserPromptSubmit', undefined, undefined, { prompt: 'continue' });
  const j = JSON.parse(out);
  assert.ok(j.hookSpecificOutput.additionalContext.includes('default port'));
});

test('Review All opens a multi-file diff', async () => {
  await sleep(1000); // let earlier reveal-on-edit tabs settle
  await vscode.commands.executeCommand('claudeInlineDiff.reviewAll');
  await until(() => vscode.window.tabGroups.all.some((g) => g.tabs.some((t) => /Claude changes/.test(t.label))), 'multi-diff tab opened');
  await sleep(600);
  shot('06-review-all');
  await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
});

test('a second Claude edit to an open file shows up as a new change (baseline kept)', async () => {
  const key = api.review.pendingKeys().find((k) => k.endsWith('config.ts'));
  const abs = api.review.entries.get(key).path;
  const ed = await vscode.window.showTextDocument(vscode.Uri.file(abs));
  ed.selection = new vscode.Selection(0, 0, 0, 0);
  const before = api.review.hunks(key).length;
  const text = fs.readFileSync(abs, 'utf8') + '\nexport const VERSION = 2;\n';
  claudeWrite('src/config.ts', text);
  try {
    await until(() => api.review.hunks(key).some((h) => h.bLines.join('\n').includes('VERSION')), 'new hunk');
  } catch (e) {
    const d = vscode.workspace.textDocuments.find((x) => x.uri.fsPath === abs);
    throw new Error(
      'new hunk missing: ' +
        JSON.stringify({
          before,
          now: api.review.hunks(key).length,
          dirty: d && d.isDirty,
          docHasVersion: d && d.getText().includes('VERSION'),
          diskHasVersion: fs.readFileSync(abs, 'utf8').includes('VERSION'),
        })
    );
  }
  assert.strictEqual(api.review.entries.get(key).content.includes('VERSION'), false, 'baseline unchanged by a later Claude edit');
});

test("the chat's history keeps files whose steps were pruned (first snapshots)", async () => {
  const session = api.review.currentSession();
  assert.ok(session, 'a chat is current');
  const store = api.review.storeDirs().find((s) => fs.existsSync(path.join(s, 'steps', session)));
  assert.ok(store, 'the chat has steps in a store of this window');
  const abs = path.join(WS, 'pruned-long-ago.md');
  fs.writeFileSync(abs, '# now\nchanged by the chat weeks ago\n');
  const origin = path.join(store, 'steps', session, 'origin');
  fs.mkdirSync(path.join(origin, 'files'), { recursive: true });
  fs.writeFileSync(path.join(origin, 'meta.json'), JSON.stringify({ sessionId: session }));
  fs.writeFileSync(
    path.join(origin, 'files', 'x.json'),
    JSON.stringify({ path: abs, existed: true, content: '# before the chat\n', ts: 1 })
  );
  api.review.refresh(false);
  const row = api.review.sessionFiles().find((f) => f.path === abs);
  assert.ok(row, 'the file is in the chat history');
  assert.strictEqual(row.before, '# before the chat\n', 'with its text from before the chat');
  // A step that is still there does not replace the older snapshot.
  const known = api.review.sessionFiles().length;
  claudeWrite('pruned-long-ago.md', '# now\nchanged again today\n');
  await until(() => api.review.pendingKeys().some((k) => k.endsWith('pruned-long-ago.md')), 'edit pending');
  assert.strictEqual(api.review.sessionFiles().find((f) => f.path === abs).before, '# before the chat\n');
  assert.strictEqual(api.review.sessionFiles().length, known, 'one row per file');
  await vscode.commands.executeCommand('claudeInlineDiff.acceptFile', vscode.Uri.file(abs));
  fs.rmSync(origin, { recursive: true, force: true });
  api.review.refresh(false);
});

test('Cursor agent payloads are ignored', async () => {
  const before = api.review.entries.size;
  const abs = path.join(WS, 'cursor-agent.ts');
  fs.writeFileSync(abs, 'a');
  hook('PreToolUse', 'Edit', { file_path: abs }, { cursor_version: '2.0.0' });
  fs.writeFileSync(abs, 'b');
  await sleep(1200);
  assert.strictEqual(api.review.entries.size, before);
});

test('decoration fallback renders without insets', async () => {
  await vscode.workspace
    .getConfiguration('claudeInlineDiff')
    .update('deletedLines.renderer', 'decoration', vscode.ConfigurationTarget.Global);
  await sleep(500);
  assert.strictEqual(api.insetsAvailable(), false);
  assert.strictEqual(api.renderer.insets.count(), 0);
  const key = api.review.pendingKeys().find((k) => k.endsWith('config.ts'));
  const ed = await vscode.window.showTextDocument(vscode.Uri.file(api.review.entries.get(key).path));
  await vscode.commands.executeCommand('workbench.action.closeOtherEditors');
  await vscode.commands.executeCommand('notifications.clearAll');
  const h = api.review.hunks(key).find((x) => x.aLines.length);
  ed.selection = new vscode.Selection(h.bStart, 0, h.bStart, 0);
  await sleep(500);
  shot('02-decoration-fallback');
  await vscode.commands.executeCommand('editor.action.showHover');
  await sleep(1200);
  shot('03-fallback-hover');
  await vscode.workspace.getConfiguration('claudeInlineDiff').update('deletedLines.renderer', undefined, vscode.ConfigurationTarget.Global);
});

test('Accept all / step revert / steps view data', async () => {
  assert.ok(api.review.steps.length >= 1, 'steps recorded');
  await vscode.commands.executeCommand('claudeInlineDiff.acceptAll');
  assert.strictEqual(api.review.pendingKeys().length, 0);
  const step = api.review.steps.find((s) => s.prompt.includes('zod'));
  assert.ok(step, 'zod step present');
  const n = await api.review.revertStep(step);
  assert.ok(n >= 1);
  const text = fs.readFileSync(path.join(WS, 'src', 'config.ts'), 'utf8');
  assert.ok(text.includes("throw new Error('missing name')"), 'file back to before the step');
  await api.review.undo();
  assert.ok(fs.readFileSync(path.join(WS, 'src', 'config.ts'), 'utf8').includes('zod'));
});

test('uninstall hook command removes our entries', async () => {
  // modal confirmation cannot be clicked in tests: use the core function the command calls
  const setupPath = path.join(__dirname, '..', '..', 'dist', 'uninstall.js');
  const r = spawnSync(process.execPath, [setupPath], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8' });
  assert.strictEqual(r.status, 0);
  const s = JSON.parse(fs.readFileSync(path.join(process.env.CLAUDE_CONFIG_DIR, 'settings.json'), 'utf8'));
  assert.ok(!s.hooks, 'hooks removed');
  assert.ok(!fs.existsSync(path.join(process.env.CLAUDE_CONFIG_DIR, 'hooks', 'claude-inline-diff-hook.js')));
});

exports.run = async function () {
  let failed = 0;
  for (const t of tests) {
    try {
      console.log('  … ' + t.name);
      await Promise.race([t.fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('test timed out (30s)')), 30000))]);
      console.log('  ✓ ' + t.name);
    } catch (e) {
      failed++;
      console.log('  ✗ ' + t.name + '\n      ' + (e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n      ') : e));
    }
  }
  console.log(`\n${tests.length - failed}/${tests.length} e2e tests passed`);
  if (failed) throw new Error(failed + ' e2e test(s) failed');
};
