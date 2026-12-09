import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parseReflog, isCommit, gitDirOf } from '../../src/core/reflog';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const Z = '0'.repeat(40);
const line = (o: string, n: string, msg: string, s = 1796800000) => `${o} ${n} Jane Doe <jane@example.com> ${s} +0200\t${msg}`;

describe('reflog', () => {
  it('reads each move of HEAD with its time and message', () => {
    const text = [line(Z, A, 'commit (initial): first'), line(A, B, 'commit: fix(MDM-83): a: b\tc', 1796800100), 'garbage', ''].join('\n');
    expect(parseReflog(text)).toEqual([
      { old: Z, next: A, ts: 1796800000000, message: 'commit (initial): first' },
      { old: A, next: B, ts: 1796800100000, message: 'commit: fix(MDM-83): a: b\tc' },
    ]);
  });

  it('counts new and amended commits only, not what brings in changes reviewed nowhere', () => {
    const kinds = (msg: string) => isCommit({ old: A, next: B, ts: 0, message: msg });
    for (const m of ['commit: x', 'commit (amend): x', 'commit (initial): x']) expect(kinds(m), m).toBe(true);
    for (const m of [
      'commit (merge): Merge branch x',
      'pull --rebase origin development (finish): returning to refs/heads/development',
      'pull: Fast-forward',
      'merge feat/MDM-69: Merge made by the ort strategy.',
      'reset: moving to HEAD~1',
      'checkout: moving from a to b',
      'cherry-pick: x',
      'rebase (pick): x',
      'revert: Revert "x"',
    ])
      expect(kinds(m), m).toBe(false);
  });

  it('finds the git directory of a repository and of a worktree', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cid-reflog-'));
    fs.mkdirSync(path.join(dir, 'main', '.git'), { recursive: true });
    expect(gitDirOf(path.join(dir, 'main'))).toBe(path.join(dir, 'main', '.git'));
    fs.mkdirSync(path.join(dir, 'wt'));
    fs.writeFileSync(path.join(dir, 'wt', '.git'), 'gitdir: ../main/.git/worktrees/wt\n');
    expect(gitDirOf(path.join(dir, 'wt'))).toBe(path.join(dir, 'main', '.git', 'worktrees', 'wt'));
    expect(gitDirOf(path.join(dir, 'none'))).toBeNull();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
