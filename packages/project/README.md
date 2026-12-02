# @hoshigraph/project

Project loading supplies everything needed to compile and run a game from disk: the root directory, script and lock file lists, configuration, character table, and plugin schemas. It runs only in Node and is shared by `cli`, `hoshi mcp` (M2), the development server (M2), and the editor main process (M4). `cli` handles arguments, interaction, and output.

This document is **normative**. If the implementation differs, correct it to match this document. To change behavior, update this document first.

---

## 1. Stages and API

Loading consists of independent stages. Each command runs only the stages it needs:

| Stage | Function | Executes user code | Consumers |
|---|---|---|---|
| Root lookup | `findProject(from)` | No | All commands |
| File discovery | `discoverFiles(root)` | No | `fmt`, `check`, `ids` |
| Source reading | `readSource(root, path)` | No | `fmt`, `compileProject` |
| Configuration | `loadConfig(location)` | Yes (`hoshi.config.ts`) | `check`, `run`, `docs` |
| Characters | `loadCharacters(root, files)` | No | `check`, `run` |
| Plugins | `loadPlugins(root, packages)` | Yes (plugin runtime entry) | `check`, `run`, `docs` |
| Composition | `loadProject(from)` | Yes | `check`, `run` |
| Compilation | `compileProject(project)` | No | `check`, `run`, `ids` |
| Runtime preparation | `runtimeOptions(project, program)` | No (plugin `setup` already ran during loading) | `run` |
| Writing | `writeSource(root, path, text)`, `writeLocks(root, updates, options)` | No | `fmt`, `check`, `ids` |

`hoshi fmt` uses only the first three stages. It neither executes the configuration nor loads plugins, so formatting works even with broken configuration or plugins (the formatter is independent of plugins).

```ts
interface ProjectLocation {
  root: string           // Absolute path
  configPath: string     // Absolute path, <root>/hoshi.config.ts
}

interface ProjectFiles {
  scripts: string[]      // 'scripts/ch1/intro.hoshi'
  plugins?: string[]     // Top-level single-file plugin entries if plugins/ exists
  locks: string[]        // 'scripts/ch1/intro.hoshi.lock' (includes orphan lock files)
  characters: string[]   // 'characters/hina.yaml'
  unreadable: string[]   // Directories under scripts/ that could not be listed (HS5101 already reported). compileProject skips compilation.
}

interface ProjectConfig {         // After validation and filling in defaults
  id?: string
  title?: string
  version?: string                // → CompileInput.gameVersion
  entry: string                   // Entry label, defaults to 'start'
  plugins: string[]               // npm package names in configuration order
  aliases: Record<string, string> // Aliases for createRegistry
  lint: LintOptions               // → CompileInput.lint
  migrate?: GameConfig['migrate'] // → VmOptions.migrate
}

interface LoadedPlugin {
  agentsFragment?: string         // Verbatim AGENTS.fragment.md from the package root
  id: string
  version: string                 // Version from package.json
  package: string                 // Package name
  dir: string                     // Absolute package directory
  manifest: PluginManifest
  schemas: PluginSchemas          // JSON-serializable data. Plugins without a runtime part have only id and version.
}

interface Project {
  location: ProjectLocation
  files: ProjectFiles
  config: ProjectConfig
  characters: BindEnvironment['characters']
  plugins: LoadedPlugin[]         // Dependency topological order (§6.6)
  projectPlugins: { id: string; file: string; schemas: PluginSchemas }[]  // file is absolute
  runtime: PluginRuntime          // Read-only runtime registrations assembled by the plugin host (§6.8)
  env: BindEnvironment
}

interface ProjectDiagnostic {
  code: string                    // HS5xxx (§8)
  severity: 'error' | 'warning' | 'info'
  message: string
  file?: string                   // POSIX path relative to the root. Absent if no project is found.
  range?: TextRange               // Only YAML diagnostics have ranges (§5)
}

function loadProject(from: string): Promise<{ location?: ProjectLocation; project?: Project; diagnostics: ProjectDiagnostic[] }>
// Configuration load failure still returns location so the caller can display relative paths
function compileProject(project: Project, override?: { path: string; text: string }): Promise<{ compile?: CompileResult; diagnostics: ProjectDiagnostic[] }>
function runtimeOptions(project: Project, program: IRProgram): Promise<{ options?: RuntimeOptions; diagnostics: ProjectDiagnostic[] }>
// RuntimeOptions = Pick<VmOptions, 'program' | 'entry' | 'commands' | 'functions' | 'slices' | 'data' | 'game' | 'content' | 'migrate'> (§6.8)
function loadPlugins(root: string, packages: string[], sourceFile?: string, options?: ProjectLoadOptions, entries?: string[]): Promise<{ plugins: LoadedPlugin[]; projectPlugins: Project['projectPlugins']; runtime: PluginRuntime; diagnostics: ProjectDiagnostic[] }>
```

- Each stage returns `{ result, diagnostics: ProjectDiagnostic[] }`. The result itself carries no diagnostics. `loadProject` collects diagnostics from all stages.
- Stages **never throw** except for programming errors. Failures produce diagnostics.
- When root lookup or configuration loading fails, `loadProject` returns only diagnostics, without `project`. Plugin loading and compilation are skipped because compiling without the plugin list would produce spurious unknown-command errors. Other failures (a character file or plugin) omit only the affected part. `project` is still returned.
- Paths in results are **root-relative POSIX paths** regardless of operating system. These paths are passed to `compile()` and appear in the IR's `files` and in lock file paths.
- Lists use deterministic order (code-unit order for paths, §6.6 for plugins). The same project loads identically on every machine.
- Plugin diagnostics follow loading stages: location and manifests (configuration order), duplicate IDs (configuration order), engine and dependency versions (retained manifests in configuration order, dependency IDs in code-unit order), cycles (ID code-unit order), imports, registration and services (topological order, service issues in occurrence order, missing declared providers last), then missing required dependencies (loaded plugins in topological order, dependency IDs in code-unit order).

---

## 2. Root directory

`findProject(from)` walks upward from `from`. The first directory containing a regular file named `hoshi.config.ts` is the root. If none is found by the filesystem root, the result omits `location` and reports HS5001.

- Only the filename `hoshi.config.ts` is recognized. `.js`, `.mts`, and the `package.json` field are unsupported (there is only one spelling).
- For nested projects, the nearest one wins (for example, a test fixture project inside the repository).

---

## 3. File discovery

`discoverFiles(root)` inspects only the filesystem without reading configuration.

| Content | Rule |
|---|---|
| Scripts | All `*.hoshi` recursively under `scripts/` |
| Lock files | All `*.hoshi.lock` recursively under `scripts/`, including orphan lock files without a matching script (read normally) |
| Characters | `characters/*.yaml`, nonrecursive |

- **Scripts live only in `scripts/`.** The directory name is fixed. Project-private plugin directories (M2) can contain their own `examples/*.hoshi`, which a whole-tree scan would mistake for game scripts.
- Traversal skips files and directories whose names start with `.`, `node_modules`, and symbolic links (never followed, to avoid cycles and leaving the root).
- Extensions are case-sensitive. Character files must use `.yaml`.
- `.gitignore` is ignored. Project membership must be independent of version control.
- Two easily overlooked situations produce warning HS5102 while the files remain ignored: a `*.hoshi` directly under the root (it belongs in `scripts/`), and skipped symbolic links within `scripts/` or in place of `scripts` or `characters` themselves (otherwise the entire directory would silently disappear, leaving a confusing missing-entry error).
- `plugins/` discovers only top-level `.ts` and `.tsx` entries and skips `.d.ts`. Subdirectories and other files can be imported as helper modules.

Paths in `@data` are relative to the project's `data/` directory (`@data visitors from "visitors.yaml"` → `data/visitors.yaml`). Reading data tables and checking existence ship with the M1 headless runner and are outside this package's current scope.

---

## 4. Configuration `hoshi.config.ts`

### 4.1 Execution

Node ≥ 24 uses synchronous loading hooks and rolldown to transpile project-local `.ts`, `.tsx`, `.mts`, and `.cts` files, covering configuration, script functions, plugins, and their local dependencies. It skips `node_modules`. It supports `enum` and the automatic JSX runtime `react/jsx-runtime`. Relative Node imports require extensions. Use `import type` for type-only imports. Configuration import failure reports HS5002.

The configuration file is a **declaration**. Its default export is an object. Wrap it in `defineGame` for type checking.

```ts
// hoshi.config.ts
import { defineGame } from '@hoshigraph/plugin-sdk'

export default defineGame({
  title: 'Rain After School',
  version: '0.1.0',
  entry: { label: 'start' },
  plugins: ['@hoshigraph/plugin-std-vn', '@hoshigraph/plugin-std-stage'],
  aliases: { hotspot: 'room.hotspot' },
  lint: { HS4101: 'off' },
})
```

- Configuration is trusted project code, like `vite.config.ts`, and runs without a sandbox. It **should be free of side effects** (file access, network access, environment dependencies). The development server and editor may rerun it at any time. Execution count and timing are unspecified.
- `defineGame` is an identity function that supplies types only. The loader validates the shape of the default export without requiring `defineGame`.
- A `Promise` default export is unsupported. The default export must be an object directly (HS5003).

### 4.2 Fields

| Field | Type | Default | Purpose |
|---|---|---|---|
| `id` | Nonempty string | — | Game identifier (used for save directories and export starting in M2) |
| `title` | Nonempty string | — | Game title |
| `version` | Nonempty string | — | Game version, used as `gameVersion` in a lock file tombstone's `removedIn` |
| `entry` | `{ label: nonempty string }` | `{ label: 'start' }` | Game entry. Gameplay entry `{ play }` is supported in M6. |
| `plugins` | Array of unique package names | `[]` | Runtime plugins (§6). Relative and absolute paths are invalid. |
| `aliases` | `{ shortName: fullName }` | `{}` | Resolve short-name conflicts. The registry validates aliases (HS2144). |
| `lint` | `{ HS41xx: 'off' \| 'info' \| 'warning' \| 'error' }` | `{}` | Override lint severity. Keys must be lint codes. |
| `screens` | `{ splash?: [{ src, duration?, skippable? }] \| false, title?: { background?, music? } \| false }` | `{ splash: false, title: {} }` in the game bundle | Splash and title screens. `title: false` enters the game directly. |
| `gallery` | `{ cg?: string[], music?: [{ asset, title }], endings?: { name: displayName } }` | `{ cg: [], music: [], endings: {} }` in the game bundle | CGs, tracks, and ending display names. The IR supplies the ending list. `endings` only adds display names. |

- Assets in `screens` and `gallery` use logical asset names: extensionless paths relative to `assets/`. Absolute paths, URLs, and `..` segments are invalid. Backgrounds also accept reserved color names. Splash `duration` is a nonnegative finite duration in milliseconds, default 3000. `skippable` defaults to `true`.
- An invalid type for a known field produces HS5004 and fails the entire configuration load (§1). All errors are reported together.
- Unknown top-level fields produce warning HS5005. Loading otherwise proceeds normally. Later milestones extend this table as they add fields (`ai`, etc.).
- A missing entry label produces HS5006, reported by `compileProject` after successful compilation (§7). The compiler has no default entry. The default `start` exists only here.
- A name in `gallery.endings` unused by any `@end` produces warning HS5007, also after successful compilation.

---

## 5. Characters `characters/*.yaml`

Each file defines one character. **The filename without `.yaml` is the character name** and must be a script identifier (`[\p{L}_][\p{L}\p{N}_]*`). Otherwise the loader reports HS5106 and skips the file.

```yaml
# characters/hina.yaml
name: Hina
sprite:
  groups:
    outfit: [uniform, casual]
    face: [normal, smile, shy]
motions:
  peek: preset:peek_from_side
```

M1 validates the display name and fields needed for binding. It ignores other fields (`color`, `side_image`, `sprite.type`, `idle`, `voice`, etc.). The M2 stage defines the remaining fields:

| Field | Rule |
|---|---|
| File | YAML 1.2 with a top-level mapping. Syntax errors and duplicate keys produce HS5104. |
| `name` | Optional nonempty string |
| `sprite.groups` | Optional mapping from a group name (identifier) to a possibly empty array of attribute names (identifiers) |
| Attribute name | Unique across all groups for a character (HS5107). `hina.shy` looks up groups by name alone, so duplicate names would make the result depend on group order. |
| `motions` | Optional mapping from a motion name (identifier) to any value (M1 uses only the names) |

Invalid fields produce HS5105 and exclude the character from the character table. YAML file diagnostics include a range pointing to the invalid node. Only these project diagnostics carry ranges.

Result: `characters[name] = { name?, groups: sprite.groups ?? {}, motions?: keys of motions }` (omit the corresponding key when `name` or `motions` is absent). The runtime projection is `{name?, groups}`, accessible through `ctx.characters`.

---

## 6. Plugins

### 6.1 Sources

| Source | Syntax | Milestone |
|---|---|---|
| npm package | Package name listed in configuration `plugins` | M1 |
| Project-private plugin | `plugins/*.ts`, `plugins/*.tsx` (single file) | M2 |
| Plugin supplied by a kit | `plugins` in the kit manifest | M6 |

Package plugins load according to §6.4–§6.6. A single-file plugin's default export must have an `id` matching its filename without the extension. These plugins register with the same host in filename order after package plugins. Their version is fixed at `0.0.0`. They can use services from all successfully loaded package plugins. Project plugins cannot provide services to one another.

### 6.2 Package lookup

Starting at the root, walk upward following Node's `node_modules` lookup rules to find `node_modules/<package>/package.json`. **Bypass the package's `exports`** because the manifest is `package.json` itself and many packages do not expose it in `exports`. A missing package produces HS5201.

### 6.3 Manifest

The `hoshigraph` field of `package.json`:

| Field | M1 validation |
|---|---|
| `kind` | Must be `'plugin'`. Kits and style packs cannot appear in `plugins`. |
| `id` | Nonempty string matching the `id` of `definePlugin` in the runtime entry. The registry checks syntax (HS2141: must be an identifier other than `core`). |
| `engine` | Required valid semver range |
| `runtime` | Optional relative path that must resolve inside the package directory |
| `dependsOn`, `optionalDependsOn` | Optional `{ pluginId: semver range }` |
| `provides` | Optional array of unique service names (identifiers) |
| Other fields | Unchecked in M1 (`permissions` comes with M3) |

The `version` in `package.json` itself must be a valid semver version and serves as the plugin version. Any invalid item produces HS5202 (`file` points to that `package.json` relative to the root and may start with `../`). The plugin does not load.

### 6.4 Loading the runtime entry and registering

After reading and ordering all manifests (§6.6), load and register each in that order. By the time a plugin runs `setup`, all its dependencies have registered:

1. Load the module specified by `runtime` using `import()`. **The runtime entry must be importable in Node without a DOM.** It must not access `window` or `document` during import. Obtain rendering objects through `ctx` only in callbacks such as `mount`. The M1 headless runner and `plugin-sdk/testing` already require this behavior. Import failure produces HS5203.
2. Recognize a plugin definition by the **structure** of its default export: `{ id: string, setup: function }`. Do not use `instanceof` or branding, since the plugin package may bundle its own copy of `plugin-sdk`.
3. Register with the plugin host from `core` using `host.register(definition, { version, dependsOn, optionalDependsOn, provides })`. This is the single execution of `setup(api)`. `setup` must be synchronous. A thenable return, exception, duplicate registration with the same kind and name, invalid registration (non-function lifecycle callback, slice name outside the plugin, non-JSON initial slice value, etc.), or a `id` differing from the manifest produces HS5204 and prevents loading.
4. Service issues (an undeclared service provided, a declared service missing, duplicate providers of a name, or `use` failing to find a service or finding a provider outside the declared dependencies) produce HS5210. **The plugin still loads.** Its schema participates in compilation, but the error prevents running the project.
5. The host projects registrations into `PluginSchemas` from `script`, retaining only fields required for compilation. The result is pure data (comparable with `toEqual` and JSON-serializable for `hoshi docs --json`). Runtime members (`run`, `call`, initial slice values, services, etc.) go into the host-assembled `PluginRuntime` (§6.8). A plugin without a `runtime` part skips registration. Its `schemas` contains only `id` and `version`, but `content.plugins` still includes its ID and version.

Registration interfaces supported in M1:

| Interface | Included in `PluginSchemas` | Included in `PluginRuntime` |
|---|---|---|
| `api.command(name, def)` | Fields of `CommandSchema` | Projected schema with lifecycle callbacks |
| `api.modifier(name, def)` | Fields of `ModifierSchema` | — |
| `api.tag(name, def)` | Fields of `TagSchema` | — |
| `api.motion(name, def)` | Name | — |
| `api.transition(name, def)` | Name | — |
| `api.fn(name, { minArgs, maxArgs?, effect?, call })` | Fields of `FunctionSchema` | Function |
| `api.slice(name, { initial })` | — | Initial slice value and owner |
| `api.provide` / `api.use` / `api.useOptional` | — | — (services pass between plugins only during `setup`) |

### 6.5 Compatibility checks

| Check | Diagnostic | Plugin still used? |
|---|---|---|
| `engine` excludes the current runtime version (`core`'s `RUNTIME_VERSION`) | HS5205 | Yes |
| Required dependency is missing or failed to load | HS5206 | Yes |
| Present dependency (required or optional) has an out-of-range version | HS5207 | Yes |
| Dependency cycle | HS5208 | Yes (registration order within cycles follows §6.6. `use` may fail to find a service and report HS5210.) |
| Multiple packages have the same `id` | HS5209 (`file` points to the later package's `package.json`) | No. Keep only the first package in configuration order. Later packages are neither imported nor allowed to execute `setup`. |

- Version comparisons use semver with `includePrerelease` enabled. Prereleases participate in range comparisons like regular versions (`1.1.0-beta.1` satisfies `^1.0.0`). During development, official plugins and the engine use prerelease versions, so almost no ranges would match without this option.
- Compatibility issues are errors, but plugin schemas still participate in compilation. A version-mismatched plugin may still describe its commands correctly. Removing it would add an unknown-command error to every script line that uses it, obscuring the cause. Only plugins that fail loading (§6.2–§6.4) are absent.
- An absent optional dependency produces no diagnostic.

### 6.6 Order

`plugins` follows dependency topological order (required and present optional dependencies both contribute edges). Unconstrained plugins use `id` code-unit order. Cyclic plugins follow all sortable plugins in `id` order. The order is independent of `plugins` configuration order because kits and project directories can also supply plugins.

Sorting uses manifests alone and finishes before runtime entry imports. Import and registration follow this order (§6.4). A dependency is initially present if its manifest is valid. A subsequent import or registration failure also counts as missing and dependent plugins report HS5206 (as before, “missing or failed to load”).

### 6.7 Assembling `BindEnvironment`

```ts
env = {
  registry: createRegistry(plugins.map((p) => p.schemas), config.aliases),
  characters,
  // M1 omits assets. Asset naming and lookup come with M2 asset management, and play / screen name checks come with M3.
}
```

### 6.8 Runtime preparation `runtimeOptions`

`Project.runtime` is the `PluginRuntime` assembled by the plugin host:

```ts
interface PluginRuntime {
  commands: Readonly<Record<string, CommandDefinition>>   // Keyed by full name, e.g. 'vn.say'
  functions: Readonly<Record<string, FunctionDefinition>> // Keyed by script name. Names shared by multiple plugins are omitted.
  slices: Readonly<Record<string, { initial: JsonValue; owner: string }>>
  plugins: Readonly<Record<string, string>>               // Successfully registered plugin ID → version
}
```

`runtimeOptions(project, program)` produces the host-independent portion of `VmOptions` needed to run the project:

| Field | Source |
|---|---|
| `program` | Argument, the result of `compileProject` |
| `entry` | `config.entry` |
| `commands`, `functions`, `slices` | `project.runtime` |
| `data` | For each name in `program.data`, read YAML from `data/<path>`. The result must be a JSON value. |
| `characters` | `project.characters` projected to `{characterId: {name?, groups}}`, excluding compile-time motion names |
| `game` | `{ id, version: config.version ?? '0.0.0' }` if the configuration has `id`, otherwise absent |
| `content` | `{ ir: hex SHA-256 of IR JSON text, data: hex SHA-256 of canonicalJson(data), characters: hex SHA-256 of canonicalJson(characters), logic?: see below, plugins: project.plugins ID → version }`. For absent data tables or characters, hash `{}` for the corresponding field. |
| `migrate` | `config.migrate` |

- `content.logic` is the hexadecimal SHA-256 digest of the manifest of `logic/*.ts` and single-file plugin entries and their runtime dependencies. The manifest uses `canonicalJson({ modules, packages })` encoding. `modules` is sorted by project-relative path. Each entry is `[path, SHA-256 of original source]` with `/` path separators. Each `packages` entry is a resolved `[package name, version]` pair, deduplicated and sorted by name and version. Both lists include transitive imports and exclude type-only dependencies. Omit the field if neither directory exists. An empty directory hashes an empty manifest. Load and replay compare this field only when both sides have it. Authors increase the game version when generator changes require save migration.
- The caller (`hoshi run`, test tools, or shell) supplies the seed, read marks, persistent state, rollback capacity, development mode, and host callbacks (`host`).
- The caller prevents execution after loading or compilation errors (`hoshi run` and `hoshi check` use the same test). `runtimeOptions` reports only its own problems.
- Data read failures produce HS5101, invalid YAML produces HS5104, and values unrepresentable in JSON (timestamps, binary, nonfinite numbers, etc.) produce HS5108. Mapping keys may be strings or finite numbers. Numeric keys convert to strings using text conversion (`1:` → `"1"`). Other key types and duplicates after conversion (`1:` and `"1":`) also produce HS5108. In each case `file` points to the data file. Any problem prevents returning `options`.

---

## 7. Compilation `compileProject`

1. Read all scripts and lock files with `readSource`. Decode as strict UTF-8 and preserve any BOM for the parser. Unreadable files or invalid UTF-8 produce HS5101. **Skip compilation if any read fails or `files.unreadable` is nonempty (a directory under `scripts/` could not be listed).** The result then omits `compile`. With a script missing, lock migration would mark all its entities as deleted, create tombstones, and potentially delete its lock file. A write by `hoshi check` would lose all the file's line IDs. The formatter also skips writes to unreadable files.
2. Call `compile({ files, locks, env, entry: config.entry, lint: config.lint, gameVersion: config.version })`.
3. After successful compilation (`program` exists), a missing entry label in `program.labels` produces HS5006 (`file: 'hoshi.config.ts'`). Each name in `gallery.endings` absent from `collectEndings(program)` produces warning HS5007. Skip both checks after compilation failure because label and ending existence require a program.

`compileProject` writes no files. Writing is a separate stage (§7.1).

### 7.1 Writing

```ts
function writeSource(root: string, path: string, text: string | null): Promise<ProjectDiagnostic[]>
function writeLocks(
  root: string,
  updates: LockUpdate[],            // Result of compile.locks or resolveAmbiguity
  options?: { frozen?: boolean },
): Promise<ProjectDiagnostic[]>
```

- `writeSource` replaces files atomically. First write a temporary file in the same directory with a name starting with `.` (discovery skips it, §3), then rename over the destination. Preserve existing permission bits. When `text` is `null`, delete the file. An already absent file is fine. On failure, report HS5301 and remove temporary files created by this call. Leave any preexisting file of the same name to its owner.
- `writeLocks` calls `writeSource` for each update in `updates` order. A failure does not affect other files. With `frozen`, skip writing and report HS5302 for each update.
- This package owns writes because the development server (M2) and editor (M4) also write lock files after successful compilation. Output formatting, the `--frozen` option itself, and interaction remain in `cli`.

---

## 8. Diagnostics

This package owns HS5xxx. Codes, English messages, and severities are centralized in [src/diagnostics.ts](src/diagnostics.ts). Project diagnostic severities are fixed and cannot be overridden like lint severities.

| Code | Severity | Meaning |
|---|---|---|
| HS5001 | Error | Neither the current directory nor any ancestor contains `hoshi.config.ts` |
| HS5002 | Error | Configuration file cannot load (syntax, failed import, or exception during execution) |
| HS5003 | Error | Configuration file does not default-export an object |
| HS5004 | Error | Invalid configuration field value |
| HS5005 | Warning | Unknown configuration field |
| HS5006 | Error | Missing entry label |
| HS5007 | Warning | `gallery.endings` names an ending unused by any `@end` |
| HS5101 | Error | File cannot be read or is not valid UTF-8 |
| HS5102 | Warning | Ignored file: `*.hoshi` directly under the root, or skipped symlink (within `scripts/` or replacing `scripts` or `characters` itself) |
| HS5103 | Error | Single-file plugin ID differs from its filename |
| HS5104 | Error | Character file is not a valid YAML mapping |
| HS5105 | Error | Invalid character field |
| HS5106 | Error | Character filename is not an identifier |
| HS5107 | Error | Duplicate attribute name across different groups of one character |
| HS5108 | Error | Data file contains a value unrepresentable in JSON |
| HS5109 | Error | Logic module import failed or it exports an invalid function |
| HS5201 | Error | Plugin package not found (`file` points to `hoshi.config.ts`, where the package name is specified) |
| HS5202 | Error | Invalid plugin manifest |
| HS5203 | Error | Cannot import plugin runtime entry |
| HS5204 | Error | Invalid plugin definition (missing definition, mismatched `id`, throwing or asynchronous `setup`, duplicate or invalid registration) |
| HS5205 | Error | Plugin incompatible with current engine version |
| HS5206 | Error | Missing required dependency |
| HS5207 | Error | Dependency version outside range |
| HS5208 | Error | Plugin dependency cycle |
| HS5209 | Error | Multiple packages or single-file plugins use the same `id` |
| HS5210 | Error | Service issue |
| HS5301 | Error | Cannot write or delete file |
| HS5302 | Error | Lock files need updating under `--frozen` |
| HS5303 | Warning | Generated AGENTS.md region is stale. Run `hoshi agents sync`. |
| HS5304 | Error | AGENTS.md generation markers are incomplete, reversed, or duplicated |
| HS5402 | Error | Screenshot browser failed to launch or the page failed to render |

---

## 9. Directory

```
src/
├─ locate.ts       findProject
├─ discover.ts     discoverFiles (§3)
├─ source.ts       readSource (strict UTF-8)
├─ config.ts       loadConfig and field validation (§4)
├─ characters.ts   loadCharacters (§5)
├─ plugins/        Package lookup, manifest validation, ordering, import and registration, compatibility checks (§6)
├─ project.ts      loadProject, compileProject
├─ run.ts          runtimeOptions, JSON data validation, and content hashing (§6.8)
├─ headless-test-support.ts / headless-fixture.test.ts  Sample 01 route enumeration, replay, and save round-trip acceptance
├─ yaml.ts         Shared YAML parsing and error ranges for characters and data
├─ write.ts        writeSource, writeLocks (§7.1)
├─ diagnostics.ts  All diagnostic codes, messages, and severities
└─ __fixtures__/
   ├─ plugins/     Plugin stubs for stress-test samples (workspace packages)
   └─ projects/    Real projects built from the four stress-test samples
```

## Development modules and presets

The optional `loadModule(file)` on `loadProject` lets the development server inject Vite dependency caching and reloading, shared by configuration, plugin entries, and `logic/*.ts`. Without injection, loading still uses Node imports, and `fresh` appends a revision to the entry. Ordinary `logic/*.ts` exports register by name as read-only functions and receive only JSON arguments. Exports wrapped with `random(fn)` or `random(name, fn)` register as random functions. Their first argument is the `logic.<name>` stream (name defaults to the export name). The script supplies the remaining arguments. Existing schema diagnostics handle name conflicts. The browser bundle retains function module imports without serializing functions.

`parsePreset(text)` / `serializePreset(preset)` read and write preset file (`.hoshi/presets/*.yaml`) YAML: `from?`, `vars?`, `slices?`, and `persistent?`, where `persistent` is the persistent variable map. They reject duplicate YAML keys, non-JSON values, and unknown top-level fields. The CLI and debug service share core's `validatePresetVars` / `applyPreset` for variable declaration validation.

`presetPath(root, name)` validates the name and locates `.hoshi/presets/<name>.yaml`, `readPreset(root, name)` reads and parses it, and `listPresets(root)` returns sorted preset names.

## Agent collaboration

`readSource(root, path, { optional: true })` reads optional project instructions and plugin fragments. Missing files omit the text. Other read or encoding errors still produce HS5101.

`projectCatalog(project)` and `commandIdentity(entry)` project the compiler registry for the CLI, MCP, and instruction generator. `generateAgentsBlock(project)` uses only the loaded project snapshot and the bundled [English syntax reference](agents/syntax.md) to return the entire generated region including both markers. `agentsSyntax` supplies the same reference text for new project templates.

`updateAgents(project, mode)` returns project diagnostics.

- `sync` creates or updates instructions and adds a missing CLAUDE.md.
- `reload` updates only an existing AGENTS.md with intact markers.
- `check` checks only existing generated regions with intact markers, reporting HS5303 if stale.

`compileProject(project, { path, text })` replaces or adds a script in memory by project-relative path and returns whole-project compilation results and diagnostics. As with ordinary compilation, lock updates exist only in the result until the caller chooses to write them. The MCP `validate` tool uses this entry point.
