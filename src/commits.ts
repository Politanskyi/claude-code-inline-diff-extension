// Keep on commit: a file under review whose whole current content went into a commit is kept, like Keep File.
// Committing is when the user has decided the changes are good, so they should not hang in Claude Changes after it.
// Every commit counts (from Source Control, a terminal, GitLens, or Claude asked to commit), read from the reflog.
// Only a file the commit took whole is kept: one committed in part (`git add -p`) or changed after the commit stays.
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { ReviewManager, cfg } from './review';
import * as S from './core/store';
import { parseReflog, isCommit, gitDirOf, NO_COMMIT, ReflogEntry } from './core/reflog';

/** Reviews kept on commit, as `<key>@<createdAt>`: one taken back with Revert Last is not kept again. */
const KEPT_KEY = 'keptOnCommit';
const KEPT_MAX = 1000;

const idOf = (e: S.Entry): string => `${e.key}@${e.createdAt}`;
/** When the change began: the Bash command's start (its review is written when the command ends), else its creation. */
const startOf = (e: S.Entry): number => (e.startedAt && e.startedAt < e.createdAt ? e.startedAt : e.createdAt);

function git(root: string, args: string[]): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    // Paths are file names, never pathspec magic (a file named ":x" or "*.ts").
    execFile(
      'git',
      ['--literal-pathspecs', ...args],
      { cwd: root, timeout: 10_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (err, stdout) => {
        const code = err ? (typeof (err as any).code === 'number' ? (err as any).code : -1) : 0;
        resolve({ code, out: String(stdout ?? '') });
      }
    );
  });
}

export class CommitWatcher implements vscode.Disposable {
  private readonly sizes = new Map<string, number>();
  /** Repository root of a folder (null: in none), so each tick does not walk up the tree for every file. */
  private readonly roots = new Map<string, string | null>();
  /** The files a commit changed, by key (null: git could not tell). */
  private readonly commitFiles = new Map<string, Set<string> | null>();
  /** Reviews looked at already (`<key>@<createdAt>`): a new one is checked against commits made since it began. */
  private known = new Set<string>();
  /** Commits looked at in this window: a new one makes the reviews of the files it holds be looked at again. */
  private readonly handled = new Set<string>();
  private readonly autoKept: Set<string>;
  private busy = false;
  private readonly timer: NodeJS.Timeout;

  constructor(
    private readonly review: ReviewManager,
    private readonly log: vscode.LogOutputChannel,
    private readonly state: vscode.Memento
  ) {
    this.autoKept = new Set(state.get<string[]>(KEPT_KEY, []));
    this.timer = setInterval(() => void this.tick(), 1500);
    void this.tick();
  }

  dispose(): void {
    clearInterval(this.timer);
  }

  /** Repositories of the files under review in this window, by root. */
  private repos(): Map<string, S.Entry[]> {
    const out = new Map<string, S.Entry[]>();
    for (const e of this.review.entries.values()) {
      const dir = path.dirname(e.path);
      let root = this.roots.get(dir);
      if (root === undefined) {
        const r = S.projectRootFor(dir);
        root = fs.existsSync(path.join(r, '.git')) ? r : null;
        this.roots.set(dir, root);
      }
      if (!root) continue;
      const list = out.get(root) ?? [];
      list.push(e);
      out.set(root, list);
    }
    return out;
  }

  private async tick(): Promise<void> {
    if (this.busy || !cfg<boolean>('keepCommittedFiles', true)) return;
    this.busy = true;
    const seenNow = new Set<string>();
    try {
      for (const [root, entries] of this.repos()) {
        for (const e of entries) seenNow.add(idOf(e));
        const dir = gitDirOf(root);
        if (!dir) continue;
        const log = path.join(dir, 'logs', 'HEAD');
        let size: number;
        try {
          size = fs.statSync(log).size;
        } catch {
          continue;
        }
        // Looked at: reviews new since the last look (a Bash command writes its review when it ends, maybe after a
        // commit it made itself), and on a new commit the reviews of the files it holds.
        const open = entries.filter((e) => !this.autoKept.has(idOf(e)));
        const fresh = open.filter((e) => !this.known.has(idOf(e)));
        const moved = this.sizes.get(root) !== size;
        this.sizes.set(root, size);
        if (!open.length || (!moved && !fresh.length)) continue;
        // The whole reflog is read: a commit made while the window was closed counts too, if made after the change began.
        const since = Math.min(...open.map(startOf));
        const commits = parseReflog(fs.readFileSync(log, 'utf8')).filter((c) => isCommit(c) && c.ts + 999 >= since);
        const look = new Set(fresh);
        for (const c of commits) {
          if (this.handled.has(c.next)) continue;
          const files = await this.files(root, c);
          for (const e of open) if (files?.has(e.key)) look.add(e);
        }
        if (look.size && commits.length) await this.keep(root, [...look], commits);
        for (const c of commits) this.handled.add(c.next);
      }
    } catch (e: any) {
      this.log.warn('keep on commit: ' + (e?.message || e));
    } finally {
      this.known = seenNow;
      this.busy = false;
    }
  }

  private async files(root: string, c: ReflogEntry): Promise<Set<string> | null> {
    if (this.commitFiles.has(c.next)) return this.commitFiles.get(c.next)!;
    const range = NO_COMMIT.test(c.old) ? ['--root', c.next] : [c.old, c.next];
    const names = await git(root, ['diff-tree', '-r', '--no-commit-id', '--name-only', '-z', ...range]);
    const set =
      names.code === 0
        ? new Set(
            names.out
              .split('\0')
              .filter(Boolean)
              .map((rel) => S.keyOf(S.realPath(path.join(root, rel))))
          )
        : null;
    this.commitFiles.set(c.next, set);
    return set;
  }

  /** Keeps each review whose file, as it is now, is what the newest commit made since its change began holds. */
  private async keep(root: string, entries: S.Entry[], commits: ReflogEntry[]): Promise<void> {
    const keys: string[] = [];
    const shas = new Set<string>();
    for (const e of entries) {
      // Unsaved text in the editor is not what was committed.
      if (vscode.workspace.textDocuments.some((d) => d.isDirty && S.keyOf(d.uri.fsPath) === e.key)) continue;
      for (const c of [...commits].reverse()) {
        if (c.ts + 999 < startOf(e)) break;
        if (!(await this.files(root, c))?.has(e.key)) continue;
        // The newest commit with this file decides: if the file changed after it, it is not committed as it is now.
        const rel = path.relative(root, e.path).split(path.sep).join('/');
        // `git diff` does not look at untracked files: a file the commit deleted must be gone from the disk too.
        const inCommit = (await git(root, ['cat-file', '-e', `${c.next}:${rel}`])).code === 0;
        // The file as it is now is the committed one (git compares through its own filters: line endings and so on).
        if (inCommit === fs.existsSync(e.path) && (await git(root, ['diff', '--quiet', c.next, '--', rel])).code === 0) {
          keys.push(e.key);
          shas.add(c.next.slice(0, 8));
        }
        break;
      }
    }
    if (!keys.length) return;
    const ids = keys
      .map((k) => this.review.entries.get(k))
      .filter((e): e is S.Entry => !!e)
      .map(idOf);
    const n = await this.review.acceptFiles(keys, 'Keep committed files', true);
    if (!n) return;
    for (const id of ids) this.autoKept.add(id);
    void this.state.update(KEPT_KEY, [...this.autoKept].slice(-KEPT_MAX));
    this.log.info(`kept ${n} committed file(s) (${[...shas].join(', ')})`);
  }
}
