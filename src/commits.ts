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

const SEEN_KEY = 'keptCommits';
const SEEN_MAX = 500;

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
  private readonly seen: Set<string>;
  private busy = false;
  private readonly timer: NodeJS.Timeout;

  constructor(
    private readonly review: ReviewManager,
    private readonly log: vscode.LogOutputChannel,
    private readonly state: vscode.Memento
  ) {
    this.seen = new Set(state.get<string[]>(SEEN_KEY, []));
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
    try {
      for (const [root, entries] of this.repos()) {
        const dir = gitDirOf(root);
        if (!dir) continue;
        const log = path.join(dir, 'logs', 'HEAD');
        let size: number;
        try {
          size = fs.statSync(log).size;
        } catch {
          continue;
        }
        if (this.sizes.get(root) === size) continue;
        this.sizes.set(root, size);
        // The whole reflog is read: a commit made while the window was closed counts too. Only commits made after
        // a file came under review can keep it, and each commit is looked at once (an undone keep stays undone).
        const oldest = Math.min(...entries.map((e) => e.createdAt));
        const commits = parseReflog(fs.readFileSync(log, 'utf8')).filter(
          (c) => isCommit(c) && !this.seen.has(c.next) && c.ts + 999 >= oldest
        );
        for (const c of commits) await this.handle(root, c);
      }
    } catch (e: any) {
      this.log.warn('keep on commit: ' + (e?.message || e));
    } finally {
      this.busy = false;
    }
  }

  private async handle(root: string, c: ReflogEntry): Promise<void> {
    this.remember(c.next);
    const range = NO_COMMIT.test(c.old) ? ['--root', c.next] : [c.old, c.next];
    const names = await git(root, ['diff-tree', '-r', '--no-commit-id', '--name-only', '-z', ...range]);
    if (names.code !== 0) return;
    const keys: string[] = [];
    for (const rel of names.out.split('\0').filter(Boolean)) {
      const key = S.keyOf(S.realPath(path.join(root, rel)));
      const e = this.review.entries.get(key);
      // Under review since before this commit, and not edited in the editor since (unsaved text is not committed).
      if (!e || e.createdAt > c.ts + 999) continue;
      if (vscode.workspace.textDocuments.some((d) => d.isDirty && S.keyOf(d.uri.fsPath) === key)) continue;
      // The file as it is now is the committed one (git compares through its own filters: line endings and so on).
      // `git diff` does not look at untracked files: a file the commit deleted must be gone from the disk too.
      const inCommit = (await git(root, ['cat-file', '-e', `${c.next}:${rel}`])).code === 0;
      if (inCommit !== fs.existsSync(path.join(root, rel))) continue;
      if ((await git(root, ['diff', '--quiet', c.next, '--', rel])).code === 0) keys.push(key);
    }
    if (!keys.length) return;
    const n = await this.review.acceptFiles(keys, 'Keep committed files', true);
    if (n) this.log.info(`kept ${n} file(s) committed in ${c.next.slice(0, 8)} (${c.message.slice(0, 60)})`);
  }

  private remember(sha: string): void {
    this.seen.add(sha);
    const list = [...this.seen].slice(-SEEN_MAX);
    void this.state.update(SEEN_KEY, list);
  }
}
