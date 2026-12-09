// The repository's reflog (`<git dir>/logs/HEAD`): one line per move of HEAD, written by git itself whoever ran it
// (the editor's Source Control, a terminal, GitLens, Claude's Bash tool). The editor's own commit event sees only
// commits made from Source Control, so commits are read from here.
import * as fs from 'fs';
import * as path from 'path';

export interface ReflogEntry {
  /** The commit HEAD was at before (all zeros for the first commit). */
  old: string;
  /** The commit HEAD moved to. */
  next: string;
  /** When (ms). */
  ts: number;
  /** What moved it: `commit: <subject>`, `commit (amend): …`, `pull: …`, `checkout: …`, `reset: …`. */
  message: string;
}

/** Parses reflog text: `<old> <new> <name> <<email>> <seconds> <tz>\t<message>` per line. */
export function parseReflog(text: string): ReflogEntry[] {
  const out: ReflogEntry[] = [];
  for (const line of text.split('\n')) {
    const m = /^([0-9a-f]{40,64}) ([0-9a-f]{40,64}) .* (\d+) [+-]\d{4}\t(.*)$/.exec(line);
    if (m) out.push({ old: m[1], next: m[2], ts: Number(m[3]) * 1000, message: m[4] });
  }
  return out;
}

/**
 * A commit made on the branch: a new commit or an amended one. Not merges, pulls, rebases, cherry-picks, resets or
 * checkouts: those bring changes nobody reviewed here (a teammate's, an old state) into HEAD.
 */
export function isCommit(e: ReflogEntry): boolean {
  return /^commit( \((amend|initial)\))?: /.test(e.message);
}

export const NO_COMMIT = /^0+$/;

/** The repository's git directory: `<root>/.git`, or where a `.git` file points (worktrees, submodules). */
export function gitDirOf(root: string): string | null {
  const dotGit = path.join(root, '.git');
  try {
    const st = fs.statSync(dotGit);
    if (st.isDirectory()) return dotGit;
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dotGit, 'utf8'));
    return m ? path.resolve(root, m[1]) : null;
  } catch {
    return null;
  }
}
