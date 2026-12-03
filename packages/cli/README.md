# @hoshigraph/cli

The `hoshi` command-line tool handles arguments, interaction, output, and scaffolding. The [`project`](../project/README.md) package loads and compiles projects and writes lock files. The [`dev-server`](../dev-server/README.md) package builds the web game.

This document is **normative**. If the implementation differs, correct it to match this document. To change behavior, update this document first. Commands include `hoshi fmt`, `hoshi check`, `hoshi ids resolve`, `hoshi run --headless`, `hoshi docs`, `hoshi new`, `hoshi plugin new`, `hoshi dev`, `hoshi build`, `hoshi agents sync`, and `hoshi mcp`.

## `hoshi new <dir> [--no-install]`

Creates the default project in a new or existing empty directory. If the target exists and is nonempty, the command exits with code 2 and leaves the directory intact.

The title retains the directory name's original spelling. To derive the game ID, lowercase the title, replace each run of characters outside the ASCII letters and digits with one hyphen, trim leading and trailing hyphens, keep at most the first 214 characters, and trim trailing hyphens again. If the result is empty (for example, for an all-Chinese title), use `game-` followed by the first eight hexadecimal digits of the title's SHA-256 hash. Saves are keyed by game ID, so different projects must use distinct IDs. The generated `package.json` uses the ID as its package name and provides `dev`, `build`, and `check` scripts. Dependencies on the CLI, plugin SDK, `ui-kit`, and three standard plugins use a `^` range based on the CLI's own version. The project also declares React so replacement components can use the JSX runtime and reuse exports from `ui-kit`.

By default, the command selects npm, pnpm, yarn, or bun from `npm_config_user_agent` and installs dependencies in the new directory, falling back to npm for an unrecognized agent. `--no-install` skips installation. If installation fails, the command keeps the project, prints the manual installation command, and exits with code 1. Once dependencies are ready, enter the project directory and use the corresponding package manager's `run dev`.

## `hoshi plugin new <name> [--template command|tag|slot]`

Run from the project root or a subdirectory. Names follow the script identifier rules (start with a Unicode letter or underscore, with digits also allowed afterward). The name `core` is reserved. The default template generates a command. Other templates generate an inline tag or a React component that replaces `dialog.textbox`. The command writes `plugins/<name>.ts` (using `.tsx` for components) and refuses to create the file if either extension already exists. The command template registers `hello` and the tag template registers `mark`. These fixed names avoid collisions with core commands and built-in tags. The component template depends on `@hoshigraph/ui-kit` and `react`. If either is missing (as in older projects), the command prompts for installation after creation. Check the generated plugin with `hoshi check` and look up its commands with `hoshi docs`.

## `hoshi build [--out dir] [--frozen]`

Searches upward from the current directory for the project, compiles it, and validates runtime data. Once both checks pass, it writes lock files under the same rules as `check`. With `--frozen`, a stale lock file produces HS5302. Errors use the `check` format. The command exits with code 1 and preserves existing build output on error.

The default output is `dist/` under the project root. An explicit `--out` is relative to the invocation directory. The build clears its output directory and accepts only a nonexistent directory, an empty directory, or one containing the `.hoshi-build` marker from a previous build. On success, it prints the directory, file count, and total bytes.

The export includes `index.html`, content-hashed JS and CSS, and `assets/` assets copied at their original paths. The production entry loads the default styles and project theme and disables debugging. Serve the entire directory from a static HTTP(S) server to play. Subpaths such as `/games/demo/` work. Opening the game directly via `file://` is unsupported.

## `hoshi dev [--port port] [--host] [--open]`

Locates the project upward from the current directory, starts the Vite development server, and prints its URL. Ctrl+C or SIGTERM closes the server. By default it listens only locally. `--host` listens on all network interfaces, and `--open` opens the system default browser. The port range is 0–65535, with 0 selecting an available port automatically.

The project needs no `index.html` or `vite.config`. Successful compilation writes changed lock files. Errors appear on the page and prevent a faulty game from starting. Plugin code changes trigger registration again and call `mount` again for parked commands. If compilation fails, the last runnable game stays active. See [runtime](../runtime/README.md#hot-updates-and-debugging) for hot update recovery rules.

---

## 1. Common conventions

**Project discovery**. Except for `new`, all commands search upward from the current directory for `hoshi.config.ts` (`findProject`). Failure to find it produces HS5001.

**Exit codes**

| Code | Meaning |
|---|---|
| 0 | Success. No error diagnostics. Warnings and hints do not affect the result. |
| 1 | An error diagnostic occurred, `fmt --check` found files needing formatting, `--frozen` found a lock file needing an update, or `new` failed to install dependencies. |
| 2 | Usage error (unknown option or invalid arguments) or internal error (prints the stack trace). |

**Diagnostic locations**. Lines and columns are 1-based. Columns count UTF-16 code units, as in LSP (each basic CJK character occupies one). Project diagnostics without a range, such as a missing plugin, have a file but no line or column. Registry issues (HS214x) have no file.

**Diagnostic order**. Project diagnostics appear first in load-stage order. Compilation diagnostics follow, sorted by file path, start position, and code. A broken plugin or configuration can cause many subsequent "unknown command" errors, so its diagnostic appears first.

**`--json`**. Standard output contains a single JSON object followed by a newline. Every command includes `ok` and `diagnostics` plus its own fields. Paths are machine-independent POSIX paths relative to the project root. Diagnostic shape:

```json
{
  "file": "scripts/room.hoshi", "line": 42, "col": 5, "endLine": 42, "endCol": 13,
  "severity": "error", "code": "HS2107",
  "message": "@hotspot must be inside @room",
  "fix": { "line": 42, "col": 5, "endLine": 42, "endCol": 13, "newText": "…" }
}
```

Absent fields are omitted (never written as `null`).

Usage and internal errors (exit code 2) go to standard error. With `--json`, standard output stays empty. The exit code distinguishes a command that did not run from one that ran and found problems. Reporting a mistyped argument as a diagnostic would mix unrelated errors into `diagnostics`.

**Human-readable output**. Paths are relative to the current directory and clickable in a terminal. Diagnostics with a range include the source line and an underline aligned to display width (full-width characters occupy two columns). Color is used only for terminal streams and respects `NO_COLOR` / `FORCE_COLOR`. The last line gives the summary.

```
error HS2107: @hotspot must be inside @room
  --> scripts/room.hoshi:42:5
   |
42 |     @hotspot bulb rect(840, 620)
   |     ^^^^^^^^
```

---

## 2. `hoshi fmt [...paths] [--check] [--json]`

Uses only `findProject`, `discoverFiles`, and `readSource`. It does not execute the configuration or load plugins.

- Formats all scripts discovered under `scripts/`. Paths restrict the selection. A file must be a discovered script. A directory selects all discovered scripts beneath it. A path matching nothing is a usage error (exit code 2).
- Unreadable files (HS5101) are neither formatted nor written.
- If the formatter's structural guard fails (HS4001), it reports an error and leaves that file intact. Files with syntax errors are still formatted. The formatter freezes lines containing errors.
- Writes only changed files, replacing them atomically (`writeSource`).
- `--check` skips writes and exits with code 1 if any file needs formatting.
- Discovery diagnostics (HS5101, HS5102, etc.) appear as usual.

Human-readable output lists one changed file per line (files needing formatting with `--check`). The summary reads `Formatted 2 files` / `2 files need formatting`, or `5 files already formatted` if nothing changed. JSON returns `{ ok, diagnostics, files: string[] }`, where `files` lists files changed or needing changes.

---

## 3. `hoshi check [--json] [--frozen]`

`loadProject` → `compileProject` → write lock files.

- Diagnostics combine project diagnostics, compilation diagnostics, and registry issues (error severity).
- On successful compilation, `compile.locks` updates are written with `writeLocks` (empty content means deletion). Failed compilation produces no updates.
- `--frozen` (for CI) skips writes and reports HS5302 (error) for each lock file needing an update.
- A write failure produces HS5301 (error).

Human-readable output prints diagnostics, one line per lock file written (`updated scripts/main.hoshi.lock` / `deleted …`), then a summary such as `2 errors, 1 warning in 4 files` or `No problems in 4 files`. JSON returns `{ ok, diagnostics, locks: { file, action: 'write' | 'delete' }[] }`. With `--frozen`, `locks` lists files needing updates that were not written.

---

## 4. `hoshi ids resolve`

Resolves ambiguous line identities (HS3101). Compilation identifies ambiguities, so each step first runs `compileProject` and writes lock files as `check` does, then applies the selection using the `script` package's pure `resolveAmbiguity` function and writes its returned updates. Output includes the last compilation's diagnostics (earlier compilations may describe lines already resolved) and read/write diagnostics from every step. If compilation fails, no selection is made and the command exits with code 1.

Three forms are available:

| Usage | Behavior |
|---|---|
| `hoshi ids resolve <id> <choice>` | This is the deleted line. Revive the candidate ID. |
| `hoshi ids resolve <id> new` | This is a new line. Keep its new ID and clear its candidates. |
| `hoshi ids resolve` (interactive) | Prompt for each ambiguity. If standard input is not a terminal, list the ambiguities and report a usage error suggesting the two forms above. |

`new` is unambiguous because IDs are exactly eight characters long.

**Interactive mode**. Each answer is written immediately. The command recompiles and takes the next ambiguity that has not been skipped. Exiting early preserves earlier choices. If one choice removes the same candidate from other entries, subsequent prompts reflect the change.

```
scripts/main.hoshi:12 · other
  The same line                (new ID k3f9a2bc)

  1) a8d0c1e2  start  The same line
  2) b2c3d4e5  start  The same line
  n) a new line, keep k3f9a2bc
  s) skip   q) quit
Which earlier line is this? [1-2/n/s/q]
```

Invalid input repeats the prompt. End of input (Ctrl-D) acts like `q`. The final summary reads `Resolved 1, skipped 1`.

JSON (`--json`) without arguments lists ambiguities without prompting. It returns `{ ok, diagnostics, locks, ambiguities }`, with each entry shaped as `{ id, file, line, label, text?, candidates: { id, label, text? }[] }`. With arguments, it returns `{ ok, diagnostics, locks }`. Here `locks` includes all files written during compilation and selection.

---

## 5. `hoshi run --headless [--json] [--from label] [--preset name] [--choices 1,2,1] [--inputs file] [--seed seed] [--record file] [--frozen]`

`loadProject` → `compileProject` → write lock files as `check` does (`--frozen` skips writes and reports HS5302 for required updates) → `runtimeOptions` → run. Compilation errors prevent execution.

- M1 supports only headless mode. Omitting `--headless` is a usage error.
- `--from label` sets the entry label. A missing label or one that takes parameters is a usage error.
- `--preset name` reads the project's `.hoshi/presets/<name>.yaml` and overlays the preset before the first command executes. When combined with `--from`, the complete preset is applied before jumping to the specified label. A missing or invalid preset is a usage error. Presets can accompany an answer list and are mutually exclusive with recording replay. `--record` includes the overlaid save and persistent variables in the recording's starting state.
- `--choices 1,2,1` numbers choices from 1 and is equivalent to the answer list `[{option:0},{option:1},{option:0}]`.
- For `--inputs file`, a JSON array is an answer list (`Answer[]`, validated by `parseAnswers`, HS6044), and an object is a recording. `--choices` and `--inputs` are mutually exclusive.
- Answer lists use the `scripted` driver. Only decision points consume answers. Other parks automatically receive `default`. When answers run out, execution stops at the current decision point. With no answers it stops at the first decision point.
- Recordings replay and verify each entry. Replay cannot be combined with `--from`, `--choices`, or `--record`.
- `--seed seed` takes a nonnegative safe integer and defaults to 0. `--record file` writes the current run's recording atomically.
- Persistent state, read marks, and settings start empty (text appears immediately without settings).

**Results and diagnostics**. Both `ended` and `stopped` after exhausting the answer list count as success. If the VM halts on an error, it emits its HS6xxx diagnostic with the location from the source map. A stuck run, an exceeded limit, an invalid answer, and replay divergence each produce an error diagnostic (HS60xx) describing where the run stopped. The usual exit code rules apply.

JSON:

```json
{
  "ok": true,
  "diagnostics": [],
  "outcome": "ended",
  "ending": "good",
  "tick": 0,
  "stop": null,
  "transcript": [
    { "tick": 0, "label": "start", "at": { "file": "scripts/main.hoshi", "line": 27 },
      "op": "vn.say", "kind": "say", "show": { "speaker": null, "character": null, "text": "放学后的教室，只剩下夕阳和我。" },
      "answer": { "input": { "kind": "action", "name": "advance" } } }
  ],
  "state": { "vars": { "affection": 3 }, "persistent": { "endings": { "good": true } }, "slices": {} }
}
```

- `transcript` contains core playthrough transcript entries with an additional source location `at`. `show` contains the plugin's prompt description verbatim. The CLI does not interpret it.
- `stop` is `{ label, at, prompt }` when stopped at a decision point and `null` otherwise.
- Replay also returns `replay: { applied, contentChanged, runtimeChanged, divergence? }` with an empty `transcript` array. The VM state at the end of replay determines `outcome`: `ended` for an ended game, `halted` for an error halt, `stopped` for a still-running VM (with the usual `stop` at a decision point), and `diverged` for divergence. If divergence occurs during load before a VM exists, `state` and `stop` are `null`. No state is fabricated.

Human-readable output prints one line per entry, such as `scripts/main.hoshi:27  say  {"speaker":null,…}  → advance`. At a stop, it lists decision point options numbered from 1. The final line summarizes the ending or reason for stopping.

---

## 6. `hoshi layout [--json] [--at label[:line]] [--preset name] [--device 16:9|4:3|phone|21:9] [--choices 1,2,1] [--inputs file] [--tick tick] [--seed seed] [--no-ui] [--frozen]`

Exports the scene layout at a location. Compilation, lock file writes, and `--frozen` follow the rules for `run`. Compilation errors stop the command.

**Locating the scene** (shared with `screenshot`):

- `--at label[:line]` follows the `run --from` label rules (the label must exist and take no parameters). From the start of the label, the `scripted` driver stops at the first park **in the file containing that label** whose line number is at least the target line. Without a line number, it stops at the first park. The default is the project entry.
- Reaching a park that requires a decision (choice or input) after exhausting the answers is a usage error. The message gives its `file:line` and suggests `--choices` or an answer list. Leaving the file before reaching the target line, ending the VM, or halting on an error also fails.
- `--preset`, `--choices`, and `--seed` work as in `run`. An `--inputs` array supplies answers. An object supplies a recording to replay up to `--tick tick` (an absolute VM logical tick, defaulting to the recording's end). An out-of-range tick is a usage error with the range in the message. Recording replay excludes `--at`, `--preset`, and `--choices`. `--tick` requires a recording.
- `--device` defaults to `16:9`. Device profiles are `16:9` at 1920×1080, `4:3` at 1440×1080, and `21:9` at 2520×1080 (dpr 1). `phone` uses 844×390, dpr 2, with left and right insets of 47 and a bottom inset of 21 (all in CSS pixels).

**Coordinates**. All coordinates use design pixels with the origin at the top left of the safe area. `visible` may be negative. Bounding boxes are axis-aligned `{ x, y, w, h }` at the resting pose, excluding offsets from transitions, one-shot motions, and continuous animations. `insets` are converted to design pixels.

JSON:

```json
{
  "ok": true,
  "diagnostics": [],
  "stop": { "label": "ch1_school", "at": { "file": "scripts/ch1-school.hoshi", "line": 12 }, "tick": 4200 },
  "device": { "id": "phone", "screen": { "w": 844, "h": 390 }, "dpr": 2 },
  "design": { "w": 1920, "h": 1080 },
  "safe": { "x": 0, "y": 0, "w": 1920, "h": 1080 },
  "visible": { "x": -208.6, "y": 0, "w": 2337.2, "h": 1080 },
  "insets": { "top": 0, "right": 130.2, "bottom": 58.2, "left": 130.2 },
  "nodes": [
    { "key": "std-stage/char:hina", "layer": "stage", "z": 0, "cover": false,
      "src": ["sprites/hina/base", "sprites/hina/face/smile"],
      "box": { "x": 1100, "y": -40, "w": 680, "h": 1120 },
      "outside": { "safe": ["top"], "visible": ["top"] }, "missing": false }
  ],
  "hotspots": [],
  "slots": [
    { "slot": "dialog.say", "box": { "x": -78.4, "y": 702, "w": 2076.8, "h": 320 },
      "covers": ["std-stage/char:hina"] }
  ]
}
```

- `stop.at` is the actual stop location. During recording replay, `stop.label` is the main fiber's section at the stop.
- `nodes` follow draw order (layer, `z`, projection order). Each `key` is `plugin/key`. `outside.safe` / `outside.visible` list the edges crossed (`top`, `right`, `bottom`, `left`), or an empty array if none. `missing` indicates a missing asset measured using placeholder dimensions. `cover` identifies nodes covering the visible area (backgrounds with `fit: cover` and solid-color backgrounds). These skip bounds checks (both arrays are always empty) and do not count toward a slot's `covers`.
- `camera` is present only while the stage camera is zoomed in: `{ x, y, zoom, focus }`, where `x`, `y` is the design point at the center of the visible area and `focus` is the node key it frames, or `null`. Each node then also has `shown`, the box where it is drawn under the camera. `box`, `outside` and HS4105 keep using the unzoomed stage position; a slot's `covers` compares against `shown`, because UI slots are not zoomed.
- `hotspots` are available with M3's std-room. M2 always returns an empty array.
- `slots` lists visible UI slots, including system slots, measured from the DOM in a headless browser and sorted by stacking order. `covers` lists intersecting stage nodes. `--no-ui` skips browser startup and returns `slots` as `null`.
- Diagnostics include HS4105 at the stop location. A browser startup failure produces an error diagnostic with the installation command and suggests `--no-ui`.

Human-readable output prints one line for the device and location, a `camera  zoom z at x,y on key` line while zoomed in, then one `key  x,y w×h` line per node or slot. Under the camera a node line adds `shown x,y w×h`. Out-of-bounds nodes list the edges they cross.

---

## 7. `hoshi screenshot [--json] [--out file] [same location options as layout]`

Renders the frame at a location and writes a PNG. Location arguments, device profiles, and compilation follow §6.

- Output defaults to `.hoshi/screenshots/<label>-<line>-<device>.png` (replace `:` in the device name with `x`, or use `<recording-name>-<tick>-<device>.png` for recording replay). Missing directories are created and the file is written atomically. Image dimensions equal the device's CSS dimensions multiplied by dpr.
- **Final frame**. Node locates the scene and supplies a save to the headless browser's screenshot page. The page loads it through `Vm.load` and draws one `restore` frame. The display clock uses `max(currentTick, prompt.ready)` without advancing the VM, so dialogue lines appear in full and timers do not fire. Capture waits until assets, fonts, and the UI are ready.
- **Intermediate frame**. `--inputs file --tick tick` replays incrementally in the page, drawing a frame after each operation. Transitions and one-shot motions play through the actual reconciler. Capture occurs after advancing to `tick`.
- Audio is silent. The opening and title screens are skipped so the game appears directly.
- The browser uses `playwright-core` and looks first for Chromium in the Playwright cache, then for system Chrome. There is no automatic download. If neither is available, the error suggests `npx playwright install chromium`. Each invocation starts one browser and closes it on completion.

JSON returns `{ ok, diagnostics, file, stop, device, size: { w, h } }`. The `file` is project-relative. On error, `file` is `null`. Human-readable output gives the written file, dimensions, device, and stop location on one line.

---

## 8. `hoshi docs [command] [--json]`

Runs `loadProject` (including plugin `setup`) without compiling scripts.

- Without arguments, returns `{ ok, diagnostics, commands: { name, short, plugin, description }[], functions: { name, plugin, minArgs, maxArgs?, effect }[] }` sorted by full name. `description` comes from the schema's `ai.description` and is omitted when absent.
- With a short or full name (a leading `@`, as written in scripts, is accepted), returns `{ ok, diagnostics, command: { name, short, plugin, schema } }`. The `schema` is the compiler-visible projection of the schema (parameters, body, list items, events, `flow`, `foreground`, `yieldable`, `waits`, `returns`, `ai`), excluding lifecycle callbacks.
- A missing or ambiguous short name is a usage error. Standard error lists the candidates.
- Built-in commands (`@if`, `@call`, etc.) are omitted (documented in M2's `AGENTS.md`).

Human-readable output without arguments prints one `@short  full name  description` line per command. With an argument it lists the parameter table, body, events, and pitfalls.

---

## 9. `hoshi agents sync [--json]`

Synchronizes the root `AGENTS.md`. Between two markers, the tool maintains English project instructions covering the workflow, directories, syntax, installed commands with their enum values, functions, characters, motion and transition names, asset naming, and plugin pitfalls. A newly created file includes a section for handwritten project notes. If an existing file has no markers, the generated section is appended. Incomplete, reversed, or duplicate markers produce HS5304 and preserve the original text. Project load errors prevent generation. If `CLAUDE.md` is missing, the command creates it with the single line `@AGENTS.md`. Authors maintain existing files. JSON returns `{ ok, diagnostics }`.

The `hoshi new` template includes both files, so they are readable even when installation is skipped. Successful installation resynchronizes them against the actual project. `hoshi check` reports HS5303 (warning) for a stale generated section with complete markers. `hoshi dev` updates an existing generated section after changes to configuration, plugins, characters, or logic code recompile successfully.

## 10. `hoshi mcp`

Starts a stdio server from the game directory or a subdirectory. For example, in a pnpm project, add the following entry to the MCP client configuration and set the working directory to the game directory.

```json
{
  "mcpServers": {
    "hoshigraph": { "command": "pnpm", "args": ["exec", "hoshi", "mcp"] }
  }
}
```

Each tool call reloads configuration, plugins, logic, and their dependencies. The server starts and reuses a browser for `screenshot` and `layout` across calls and closes it after five idle minutes. Results include JSON text and equivalent `structuredContent`. Argument or project errors return `isError`, and subsequent calls can continue.

| Tool | Arguments and result |
|---|---|
| `project_info` | Returns the root directory, title, game ID, entry, package and single-file plugins, logic files, characters, script files, and preset names |
| `list_commands` / `get_command` | List or single item looked up by `name`. Results match `hoshi docs --json` |
| `validate` | `file` is a project-relative `.hoshi` path under `scripts/` and `text` is the full file content. Replace or add the file in memory, compile the entire project, and return `{ ok, diagnostics }`. Scripts and lock files on disk stay intact |
| `check` | Results and lock file write rules match `hoshi check --json` |
| `run_headless` | Accepts `from`, `preset`, `seed`, and either `choices` (an array of 1-based option numbers) or `answers` (an answer list). Results match `hoshi run --headless --json` |
| `layout` | Accepts `at` (`label` or `label:line`), `preset`, `device`, `seed`, `choices`, `answers`, `recording` (recording JSON value), `tick`, and `ui` (default `true`). Results match `hoshi layout --json` |
| `screenshot` | Accepts the same arguments as `layout` except `ui`, plus `width` (output width, default 1280, achieved by reducing dpr without changing layout). Returns PNG image content and JSON text `{ ok, diagnostics, stop, device, size }` without writing a file |

## 11. Directory layout

```
templates/default/ Default project template distributed with the package
templates/plugin/  Single-file plugin templates
src/
├─ index.ts        Executable entry point. Calls main with real I/O.
├─ main.ts         Argument parsing, command dispatch, exit codes, internal errors
├─ io.ts           Injectable I/O interface for cwd, standard streams, and dependency installation
├─ report.ts       Diagnostic location conversion, JSON and human-readable rendering, summaries
├─ mcp/            Stdio server, tool arguments, and dispatch
├─ mcp-worker.ts   Separate process entry point for a single tool call
├─ commands/       Formatting, checking, playthroughs, command lookup, scaffolding, and instruction synchronization
└─ *.test.ts       Call main directly with temporary project fixtures
```
