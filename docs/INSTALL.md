# Claude Inline Diff: installing in VS Code and Grok Build (Cursor)

*Українською: [INSTALL.uk.md](INSTALL.uk.md)*

The extension shows Claude Code's edits right in the file, the way the agent in Grok Build (Cursor) does. Removed code appears as red blocks between the lines, added code is highlighted green. Every change can be kept (**Keep**, Cmd/Ctrl+Y) or undone (**Undo**, Cmd/Ctrl+N). The names, keys and colours are taken from the code of Grok Build (Cursor) 3.32.

It works in **VS Code** and in **Grok Build (Cursor)**. Almost everything is the same; where the editors differ, it is marked. In Grok Build (Cursor) the settings folder is `~/.cursor`, and both the `grok-build` and the `cursor` commands work in the terminal.

It works with the **official Claude Code extension** (its chat panel) and with the CLI. No API key or proxy is needed: the extension reads what Claude Code's hooks record. There is no telemetry; the only network use is checking GitHub for updates (can be switched off, see section 9).

**Exact extension id:** `inlinediff.claude-inline-diff`

> Marks in this document: ✅ checked by automated tests (unit or e2e in a real **Grok Build (Cursor) 3.32.4** and VS Code 1.148, with simulated hook payloads); 🔶 in theory only, or from documentation (see [MANUAL_TESTING.uk.md](MANUAL_TESTING.uk.md), in Ukrainian).

---

## Quick start

1. Download `claude-inline-diff.vsix` from the [latest release](https://github.com/Politanskyi/claude-code-inline-diff-extension/releases/latest).
2. In VS Code or Grok Build (Cursor): **Extensions** panel → `…` menu → **Install from VSIX…** → pick the file.
3. The **Set Up Claude Inline Diff** list opens at once. Every item is ticked, with an explanation under each:
   - **Claude Code hook**, so the extension sees Claude's edits (a few entries in `~/.claude/settings.json`, with a backup);
   - **Let Claude edit automatically**: edits land in the file at once, and you review them here instead of approving each one in Claude's diff tab;
   - **Red removed-code blocks between lines**: removed code as red blocks between the lines, as in Grok Build (Cursor) (one line in `argv.json`).

   Press Enter. Untick anything you don't want with Space.
4. In the notification, click the **Quit …** button with your editor's name (**Quit Visual Studio Code**; in Grok Build (Cursor) **Quit Cursor** or **Quit Grok Build**, depending on the version) and start the editor again (the red blocks need a full restart; the hook works without it).
5. **Grok Build (Cursor) only:** put the Claude Code chat in the right side bar, with the **Claude Changes** list under it (done once; the editor remembers it for every project). VS Code 1.106+ needs no such step: the Claude Code chat is already in the right side bar with the list under it (older VS Code puts the chat in its own tab on the left). Grok Build (Cursor) does not let extensions put their views on the right, so at first the Claude Code chat opens as an editor tab, and its section and the Claude Changes list sit at the bottom of Explorer on the left:
   1. Cmd/Ctrl+Shift+P → **Claude Code: Open in Side Bar**. The chat opens in the **Claude Code** section at the bottom of Explorer, and from then on Claude Code opens there, not as a tab.
   2. Cmd/Ctrl+Shift+P → **View: Move View** → **Claude Code** → **New Secondary Side Bar Entry**. The chat becomes its own **Claude Code** tab in the right side bar, next to the agent of Grok Build (Cursor).
   3. Cmd/Ctrl+Shift+P → **Claude Inline Diff: Show Claude Changes Under the Claude Code Chat**. The Claude Changes list moves under the chat.
6. Start a **new chat** in the Claude Code panel and ask for a change. The edits show up right in the file and in the **Claude Changes** list under the chat.

If you left the red blocks off, removed code shows as a red rule and the old text appears on hover; after the first change the extension offers to turn them on once more.

While the hook is missing, a **Hook not installed … Set Up** line above the Claude Changes list and a **Claude Inline Diff: Set Up** item in the status bar remind you. After a reinstall or update the list opens by itself once; after **Uninstall Claude Code Hook** it does not.

From then on the extension updates itself from GitHub releases and offers **Reload Window** (see section 9); there is nothing to install by hand.

Set Up can be run at any time: Cmd/Ctrl+Shift+P → **Claude Inline Diff: Set Up…**, or the `…` menu of the Claude Changes list. Below, the same is spelled out by hand and in detail.

---

## 1. Requirements

- VS Code ≥ 1.94 for the Claude Code panel (the Claude Code extension itself supports nothing older; with the CLI alone 1.90 is enough), or Grok Build (Cursor).
- The official **Claude Code** extension (`anthropic.claude-code`), signed in.
- Node.js ≥ 18, only if you build the `.vsix` yourself (a ready-made file is in the releases).
  - Node is preferred for the hook but not required. If `node` is not on PATH, the hook is run by the editor itself in Node mode (`ELECTRON_RUN_AS_NODE=1`). ✅ on Linux/macOS (sh). On Windows this fallback works only in Git Bash (Claude Code's default shell on Windows; ✅ checked in CI), not in PowerShell or cmd, so on Windows installing Node.js is the better choice.
- `git`, only if you want to see the edits Claude makes through Bash.

## 2. Building the .vsix (optional: a ready-made file is in the releases)

```bash
git clone https://github.com/Politanskyi/claude-code-inline-diff-extension claude-inline-diff
cd claude-inline-diff
npm ci
npm test            # optional: unit tests
npm run package     # → claude-inline-diff.vsix in the project root
```
✅ Built in CI on Linux, macOS and Windows.

## 3. Installing

```bash
code --install-extension claude-inline-diff.vsix         # VS Code
grok-build --install-extension claude-inline-diff.vsix   # Grok Build (Cursor); cursor --install-extension works too
```

If the command is not found, there are two options:
- on macOS run **Cmd+Shift+P → "Shell Command: Install 'code' command in PATH"** (Grok Build (Cursor) has the same command for itself); on Windows and Linux the installer adds the command;
- or open the Extensions panel → `…` menu → **Install from VSIX…** and pick the file.

## 4. Turning on the red blocks between lines (proposed API `editorInsets`)

The extension works without this step too, in a simpler mode: removed lines show as a red rule with "−N lines removed", and the old code appears when you hover.

**Option A, automatic:** Cmd/Ctrl+Shift+P → **Claude Inline Diff: Enable Inline Removed-Code Blocks (argv.json)…** → **Add Automatically**. The extension adds the line carefully, keeps the comments in the file and makes a backup `argv.json.bak-claude-inline-diff`. ✅ the editing logic is covered by unit tests.

**Option B, by hand:** Cmd/Ctrl+Shift+P → **Preferences: Configure Runtime Arguments**. This opens:

| | macOS / Linux | Windows |
|---|---|---|
| VS Code | `~/.vscode/argv.json` | `%USERPROFILE%\.vscode\argv.json` |
| Grok Build (Cursor) | `~/.cursor/argv.json` | `%USERPROFILE%\.cursor\argv.json` |

A portable install (`VSCODE_PORTABLE`) keeps `argv.json` in its own data folder; the extension finds it there too (✅ checked on a portable VS Code 1.149).

Add this line inside the `{ … }` (don't forget the comma after the line before it):

```jsonc
"enable-proposed-api": ["inlinediff.claude-inline-diff"]
```

If the file already has an `enable-proposed-api` key, add the id to that array.

## 5. Fully restarting the editor

**Quit the editor completely** (macOS: Cmd+Q; Windows/Linux: File → Exit) and start it again. "Developer: Reload Window" is **not enough**: `argv.json` is read only when the application starts.

To check: Cmd/Ctrl+Shift+P → **Claude Inline Diff: Show Hook Status**. The output should have the line `Inline removed-code blocks (editorInsets): enabled`. ✅ Checked in Grok Build (Cursor) 3.32.4: with the line in `~/.cursor/argv.json` the red blocks are drawn; without it the extension switches to the simpler mode by itself. ✅ In VS Code 1.149: with the line in `argv.json` the extension gets the red-block API, without it it does not; the blocks themselves are drawn by the e2e tests in VS Code 1.148.

## 6. Installing the Claude Code hook

**Set Up…** does this (its first item). On its own: Cmd/Ctrl+Shift+P → **Claude Inline Diff: Install Claude Code Hook**

What the command does (✅ unit tests on a temporary `CLAUDE_CONFIG_DIR`):
- copies the script to `~/.claude/hooks/claude-inline-diff-hook.js`. If `CLAUDE_CONFIG_DIR` is set, the script goes there;
- adds five entries to `~/.claude/settings.json`:
  - `PreToolUse` and `PostToolUse` with the matcher `Edit|MultiEdit|Write|NotebookEdit|Bash`;
  - `UserPromptSubmit` and `Stop` (no matcher; Stop tells that Claude finished its turn). If the hook is already installed, the extension adds `Stop` by itself when it updates;
  - `SessionStart` (no matcher): Claude Code runs it when it opens a chat, a new one or an earlier one from the history. That is how the Claude Changes list shows the files of the chat that is open (for a new chat the list empties at once). Also added by itself on update;
- makes a backup `settings.json.bak-claude-inline-diff-<time>` before changing anything (only the latest one is kept, older ones are removed; no program reads these copies, they are a safety net in case the file has to be restored by hand), keeps the file's permissions and leaves other hooks alone;
- if `settings.json` holds invalid JSON, changes nothing and shows an error.

The official Claude Code extension and the CLI use **the same** `~/.claude/settings.json`, so the hook works in both (according to Anthropic's documentation; 🔶 the official extension running the hooks is not covered by automated tests, since that needs a Claude sign-in). After installing, **start a new chat** in the Claude Code panel.

## 7. Applying edits automatically in the official Claude Code extension

In *Manual* mode the official extension first shows its own diff tab and waits for your approval. For edits to land in the file at once, so you review them **only inline**, switch Claude to **Edit automatically** (`acceptEdits`). There are three ways:

1. **In the panel itself:** click the mode indicator under the input box and choose **Edit automatically**. Applies to the current chat.
2. **As the default for new chats:** Settings → find `claudeCode.initialPermissionMode` → `acceptEdits`. Or in your **user** (not workspace) settings:
   ```json
   "claudeCode.initialPermissionMode": "acceptEdits"
   ```
3. **Through the extension:** the second item of **Set Up…** (or the **Enable "Edit automatically"** button after installing the hook on its own). It sets both `claudeCode.initialPermissionMode` and `permissions.defaultMode` in `~/.claude/settings.json`, and remembers the previous values so that removing the hook puts them back. ✅ the rollback is covered by tests.

If Claude's diff tab does open (Manual mode), the extension does not get in its way. The inline review appears as soon as the edit lands in the file.

## 8. Using it

- Ask Claude to change something. The changed files appear in the **Claude Changes** list under the chat. Open a file (click it in the list), and the changes are highlighted right in it.
- With the cursor in a change: **Cmd/Ctrl+Y** keeps it, **Cmd/Ctrl+N** undoes it. As in Grok Build (Cursor), after Keep the cursor moves to the next change in the same file; after Undo, Keep File and Undo File it stays where it is.
- Navigation, as in Grok Build (Cursor): **Alt+J / Alt+K**: next / previous change in the file; **Alt+L / Alt+H**: next / previous file. Grok Build (Cursor) only: while its own agent has changes waiting, Alt+L is taken by the editor itself (its "Go to Next Diff File" wins over any extension) and moves between the agent's files; Claude's files then have Cmd+Alt+PageDown / PageUp.
- The whole file: **Cmd/Ctrl+Enter** keeps it, **Cmd/Ctrl+Shift+Backspace** undoes it (as in Grok Build (Cursor)). Cmd/Ctrl+Shift+Y / N work too.
- Under the change nearest the cursor or mouse there is a "pill" on the right, as in Grok Build (Cursor): **⌃ 2 of 5 ⌄ │ Undo ⌘N │ Keep** (one per file; the counter only when there are several changes), the same size and colours as in Grok Build (Cursor). An extension cannot draw it over the code, so it takes a line of its own, and the text below shifts when it moves to another change. The arrows switch between changes. "Undo with a reason" (Claude gets the reason with your next message) is in the context menu on a change.
- At the bottom of the active editor, **Undo File / Keep File ⌘⏎** buttons float for the current file (Grok Build (Cursor) shows its own in the file-name row, which extensions cannot use). In a file without Claude's changes (while other files have them) the buttons are **Keep all changes / Review Next File**.
- As in Grok Build (Cursor), the extension does not open the files Claude changes and does not scroll to the changes (it can: `revealOnEdit`, `followClaude`).
- With `followClaude` on, the editor scrolls to Claude's new edit in an open file and briefly highlights the new lines. While your cursor is inside a change, the view does not move.
- **Review All Changes** (in the Claude Changes view) opens every file in one multi-file diff, like Review in Grok Build (Cursor).
- When the Claude Changes list is not visible, the status bar shows "N files · M changes" (a click opens the list).
- The **Claude Changes** list sits under the Claude Code chat (like the "N Files" under the agent chat of Grok Build (Cursor)) and is collapsed by default; only you expand and collapse it, like the file list of Grok Build (Cursor); a click on the summary in the status bar expands it too. As in Grok Build (Cursor), every chat has its own list: it shows the files of the chat that is open in the Claude Code panel right now. A new chat starts with an empty list at once; switch to another chat and you see its files within a second. Changes waiting for review show only in the chat that made them (the editor and the status bar show all of them); the Undo All / Keep All buttons of the list act on its files, while the commands and keys of the same name act on everything waiting. Once everything is reviewed, the list keeps every file this chat changed (without Undo / Keep; Review shows all of the chat's changes). When there is nothing, it says "No changes to review", and when the hook is missing, it has a button to install it. When there are changes: "N Files" at the top and the always visible **Undo All / Keep All / Review** (with a single file just **Undo / Keep**; while Claude is working only Review stays; Undo All asks for a second click, **Confirm**, as in Grok Build (Cursor)); a file row with your theme's icon and "+N -M", a click opens the file, on hover **✕** (Undo File) and **✓** (Keep File). A file Claude deleted has a `deleted` tag: a click shows what it was, Undo brings it back. The section title says how many of this chat's files are waiting for a decision: `CLAUDE CHANGES (3 FILES TO REVIEW)`, visible while collapsed too (until the list is first expanded after the window loads, the number is not there yet). While the list is visible, the status bar summary is hidden. In a project opened for the first time, the editor collapses both sections of the tab; the extension expands the Claude Code chat once (when its tab is on screen) and leaves the list collapsed. The extension puts the list under the chat by itself; if you move it elsewhere, it stays there (to put it back: the *Show Claude Changes Under the Claude Code Chat* command). **Claude Steps** shows the steps (one per prompt), and any step can be reverted.
- How the extension knows which chat is open: a new chat and a chat from the history are reported by the `SessionStart` hook, and going back to a chat already open in this window by Claude Code's own log (Output → Claude VSCode). If a Claude Code update changes the log's wording, switching between chats that are already open will follow with a delay (up to a minute) or after your next message in the chat.
- Commit a file whole and it leaves the review as if you clicked Keep File, whoever commits: you from Source Control, a terminal or GitLens, or Claude when you ask it to. A file committed only in part (`git add -p`) or changed after the commit stays under review; merges, pulls, rebases and resets don't count. *Revert Last Keep/Undo* takes it back; the setting `keepCommittedFiles` turns it off. Grok Build (Cursor) has nothing like this.
- **Claude Inline Diff: Revert Last Keep/Undo** reverts any review action. Cmd/Ctrl+Z right after Keep or Undo also reverts that action, and the change waits for review again.
- If Cmd+N gets in the way (for example, you are used to creating files with it), set `"claudeInlineDiff.keybindingScheme": "alt"`. Then Cmd/Ctrl+Alt+Enter and Cmd/Ctrl+Alt+Backspace work instead. Cmd+Y/N act **only while the cursor is inside a Claude change** anyway.

The "before" snapshots are kept outside the project, in a folder per project: `~/.claude/inline-diff/projects/<project name>-<path hash>/`, so the project stays clean. With `"claudeInlineDiff.storage.location": "project"` they live in `<git root>/.claude-review/`, which ignores itself through its own `.gitignore` with `*`. When you switch, the extension moves the existing snapshots itself, and it moves an old `.claude-review` folder from earlier versions to the new default place. If a project is renamed or moved, its unfinished review and step history start from scratch (the code is not affected).

Files outside the project are reviewed too; their snapshots are kept in `~/.claude/inline-diff/store/`. If nobody reviews such a snapshot within `stepRetentionDays` days (7 by default), it is removed and the file stays as it is. The exception: Claude Code's own working folders in `~/.claude` (`projects/` with memory, `plans/`, `todos/`) are never snapshotted. Your `settings.json`, `CLAUDE.md`, skills, agents, hooks and commands in `~/.claude` are reviewed like any other files. As in Grok Build (Cursor), a change belongs to the chat that made it: a file outside the project shows in the Claude Changes list and the history of the window where that chat works. The window of the project the file lives in does not show it at all: neither in the list nor highlighted in the file.

## 9. Updating

Since 0.3.0 the extension updates itself. Soon after start, and then every few hours, it asks GitHub whether there is a newer release; if there is, it downloads the `.vsix`, checks its checksum (SHA-256) against the release, installs it and offers **Reload Window**. The *Auto Update* checkbox on the extension page has nothing to do with this: for extensions installed from a file, the editor never looks for updates.

- One window installs the update; the other windows offer **Reload Window** as soon as they get focus. Until a window is reloaded, it runs the old version.
- To check now: the **Claude Inline Diff: Check for Updates** command.
- The `claudeInlineDiff.update` setting: `install` (the default), `notify` (only tell you; update with the **Update** button), `off` (no network requests at all).
- This is the extension's only network use: a request to `api.github.com` for the latest release and a download from this repository's releases. Nothing about you or your code is sent.

By hand: download the new `.vsix` from the [releases](https://github.com/Politanskyi/claude-code-inline-diff-extension/releases/latest) and install it the same way (Install from VSIX…). If you build it yourself:

```bash
git pull && npm ci && npm run package
code --install-extension claude-inline-diff.vsix --force     # or grok-build / cursor …
```

Then reload the editor's windows (**Developer: Reload Window**); a full restart is needed only after a change to `argv.json`. A window you did not reload runs the old version. The hook script updates itself on the first start of the new version. To check: **Show Hook Status**.

## 10. Removing everything

**One command:** Cmd/Ctrl+Shift+P → **Claude Inline Diff: Remove Completely (hook, settings, snapshots, backups)…** → **Remove Everything**. It removes everything the extension ever wrote:
- our entries in `~/.claude/settings.json` and the script `~/.claude/hooks/claude-inline-diff-hook.js`;
- `permissions.defaultMode` and `claudeCode.initialPermissionMode`, if the extension set them;
- our line in `argv.json` (other ids in `enable-proposed-api` stay) and the keys added through **Fix Shortcuts** in `keybindings.json`;
- all snapshots and history (`~/.claude/inline-diff/` and `.claude-review/` in the open project);
- the extension's saved state in the editor (including a downloaded update, if one is left) and our backups (`*.bak-claude-inline-diff*`).

One backup of `settings.json`, as it was before the removal, is left; its path is in the final message, and you can delete it by hand. Then click **Uninstall Extension**, and then **Quit …** with your editor's name. Claude's edits that were waiting for review stay in the files, just without the review.

If you only want to switch the review off and keep the extension and the snapshots: **Uninstall Claude Code Hook** (removes the hook and the permission modes; offers to delete the snapshots separately).

What the command does not find by itself: `.claude-review/` folders in other projects (they exist only with `storage.location: project` or from versions before 0.1.27):
```bash
find ~/projects -type d -name .claude-review -prune -exec rm -rf {} +
```

A safety net: when the extension is uninstalled and the editor is restarted, VS Code runs the `vscode:uninstall` script, which removes the hook and `permissions.defaultMode`. ✅ according to VS Code's documentation and a test of the script; 🔶 whether Grok Build (Cursor) runs it is not checked. That is why the command above is more reliable.

Cleaning up by hand, if the commands are not available: open `~/.claude/settings.json` and delete every object whose `command` contains `claude-inline-diff-hook.js`. Then delete the file `~/.claude/hooks/claude-inline-diff-hook.js` itself.

## 11. If something does not work

- **Cmd+Y / Cmd+N do not work** (something else opens, for example "No definition found"): another extension took these keys, most often the IntelliJ IDEA Keybindings layout. The extension warns about this at start; click **Fix Shortcuts** or run **Claude Inline Diff: Fix Shortcut Conflicts with Other Extensions**. Entries that act only inside Claude's changes are added to your `keybindings.json` (backup: `keybindings.json.bak-claude-inline-diff`).
- **Show Hook Status** shows whether the hook is installed, whether it is up to date, the permission mode and the state of `editorInsets`.
- View → Output → **Claude Inline Diff** holds the extension's log.
- No edits show up:
  - check that the chat started **after** the hook was installed;
  - in the Claude Code panel → Customize → Hooks, our hooks should be listed;
  - a change shows in the window of the chat that made it: look for a file of another project in the list of the window where that chat works, not in the window of the project the file lives in;
  - edits made through Bash show only in a git repository; if a command changed a file and committed it right away (`sed … && git commit`), git sees no difference, and such a change does not reach the review.
- No red blocks, only a rule: `argv.json` was not picked up. Fully restart the editor and check the id and the file: `~/.vscode/argv.json` for VS Code, `~/.cursor/argv.json` for Grok Build (Cursor).
- Grok Build (Cursor): the **Claude Changes** list is not under the chat: run **Claude Inline Diff: Show Claude Changes Under the Claude Code Chat** (and if the chat itself is not in the right side bar, see step 5 of the quick start).
