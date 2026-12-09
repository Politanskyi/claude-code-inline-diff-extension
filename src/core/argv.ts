// Adds our extension id to argv.json's "enable-proposed-api" without breaking
// the file. argv.json is JSONC (comments allowed), so we edit text, not JSON.
import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';

/** Removes comments (keeping strings intact) so we can inspect the structure. */
function stripComments(text: string): string {
  let out = '';
  let i = 0;
  let inStr = false;
  while (i < text.length) {
    const c = text[i];
    if (inStr) {
      out += c;
      if (c === '\\') {
        out += text[i + 1] ?? '';
        i += 2;
        continue;
      }
      if (c === '"') inStr = false;
      i++;
    } else if (c === '"') {
      inStr = true;
      out += c;
      i++;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') {
        out += ' ';
        i++;
      }
    } else if (c === '/' && text[i + 1] === '*') {
      const e = text.indexOf('*/', i + 2);
      const end = e < 0 ? text.length : e + 2;
      out += text.slice(i, end).replace(/[^\n]/g, ' ');
      i = end;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

export function hasProposedApi(text: string, id: string): boolean {
  const clean = stripComments(text);
  const m = /"enable-proposed-api"\s*:\s*\[([^\]]*)\]/.exec(clean);
  return !!m && m[1].split(',').some((s) => s.trim().replace(/^"|"$/g, '').toLowerCase() === id.toLowerCase());
}

/**
 * Returns argv.json text with `id` in "enable-proposed-api" (unchanged if already there).
 * Throws if the file's structure is not recognisable (caller then shows manual steps).
 */
export function addProposedApi(text: string, id: string): string {
  if (hasProposedApi(text, id)) return text;
  const clean = stripComments(text);
  if (!clean.trim()) return `{\n\t"enable-proposed-api": ["${id}"]\n}\n`;
  const arr = /"enable-proposed-api"\s*:\s*\[([^\]]*)\]/.exec(clean);
  if (arr) {
    const closeIdx = arr.index + arr[0].length - 1; // the ']'
    const inner = arr[1];
    const sep = inner.trim() ? ', ' : '';
    // Insert after the last non-space char inside the array (positions match: comments were blanked, not removed).
    let insertAt = closeIdx;
    while (insertAt > 0 && /\s/.test(clean[insertAt - 1])) insertAt--;
    return text.slice(0, insertAt) + `${sep}"${id}"` + text.slice(insertAt);
  }
  const last = clean.lastIndexOf('}');
  const first = clean.indexOf('{');
  if (first < 0 || last < first) throw new Error('argv.json is not a JSON object');
  let p = last - 1;
  while (p > first && /\s/.test(clean[p])) p--;
  const needsComma = clean[p] !== '{' && clean[p] !== ',';
  const insert = `${needsComma ? ',' : ''}\n\t"enable-proposed-api": ["${id}"]\n`;
  return text.slice(0, p + 1) + insert + text.slice(last);
}

/**
 * Returns argv.json text without `id` in "enable-proposed-api" (unchanged if it is not there). When ours was
 * the only id, the whole property goes, with the comma that joined it to its neighbour. Comments are kept.
 */
export function removeProposedApi(text: string, id: string): string {
  if (!hasProposedApi(text, id)) return text;
  const clean = stripComments(text); // same length as text: comments are blanked, not removed
  const arr = /"enable-proposed-api"\s*:\s*\[([^\]]*)\]/.exec(clean)!;
  const same = (s: string) => s.trim().replace(/^"|"$/g, '').toLowerCase() === id.toLowerCase();
  const rest = arr[1].split(',').filter((s) => s.trim() && !same(s));
  if (rest.length) {
    const innerStart = arr.index + arr[0].length - 1 - arr[1].length;
    return text.slice(0, innerStart) + rest.map((s) => s.trim()).join(', ') + text.slice(innerStart + arr[1].length);
  }
  let start = arr.index;
  let end = arr.index + arr[0].length;
  let p = start - 1;
  while (p >= 0 && /\s/.test(clean[p])) p--;
  if (clean[p] === ',') {
    start = p; // "...prev", <ours>  →  "...prev"
  } else {
    let q = end;
    while (q < clean.length && /\s/.test(clean[q])) q++;
    if (clean[q] === ',') end = q + 1; // <ours>, "next"...  →  "next"...
    while (start > 0 && /[ \t]/.test(text[start - 1])) start--; // and the indentation of our line
  }
  return text.slice(0, start) + text.slice(end);
}

/**
 * The editor's own data folder name (`.cursor`, `.vscode`, …) from its product.json: argv.json lives there. It holds
 * when the product is renamed and its folder is not (Cursor shown as "Grok Build" still keeps `~/.cursor`).
 */
export function dataFolderOf(appRoot: string): string | undefined {
  try {
    const name = JSON.parse(fs.readFileSync(path.join(appRoot, 'product.json'), 'utf8')).dataFolderName;
    return typeof name === 'string' && /^\.[\w.-]+$/.test(name) ? name : undefined;
  } catch {
    return undefined;
  }
}

/**
 * ~/.cursor/argv.json, ~/.vscode/argv.json, …: the product's data folder when known, else guessed from its name.
 * A portable install keeps it in its own data folder (`VSCODE_PORTABLE`, which the editor reads it from).
 */
export function argvPathFor(appName: string, home = os.homedir(), dataFolder?: string, portable?: string): string {
  if (portable) return path.join(portable, 'argv.json');
  if (dataFolder) return path.join(home, dataFolder, 'argv.json');
  const n = appName.toLowerCase();
  const folder = n.includes('cursor')
    ? '.cursor'
    : n.includes('insiders')
      ? '.vscode-insiders'
      : n.includes('vscodium') || n.includes('oss')
        ? '.vscode-oss'
        : n.includes('windsurf')
          ? '.windsurf'
          : '.vscode';
  return path.join(home, folder, 'argv.json');
}
