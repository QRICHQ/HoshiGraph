# @hoshigraph/core

Runtime kernel. It provides configuration types, a plugin host, expression evaluation, a VM (transactions, logical clock, events, foreground lock, save/load and content-change resolution, rollback/rollforward, and read-tracking), headless drivers, recording and replay, and save round-trip checks.

## Plugin host API

`createPluginHost(): PluginHost`, `host.register(definition, meta): Registration`, `host.runtime(): PluginRuntime`.
Exports `PluginDefinition`, `PluginApi`, `PluginMeta`, `PluginHost`, `PluginRuntime`, `Registration`, `DefinitionProblem`, `RegistryKind`, `ServiceIssue`, `SliceDefinition`, and the registration definition and context types. `collectSchemas` and `SchemaCollection` have been removed.

Spread `PluginRuntime` directly into `VmOptions`. For Node projects, [runtimeOptions in project](../project/README.md#68-runtime-preparation-runtimeoptions) assembles the full options.

`MountContext.node` (also on `CommandContext`) provides the current `{ id, op }`. After commit, `CommandContext.diagnostic(message)` produces a `plugin-diagnostic` log of type `VmLogEntry` with field `message?: string`. Non-string messages use HS6023. `VmOptions.slices[name].owner?: string` and the host registration boundary enforce ownership.

`api.ui.slot(name, component)` registers `runtime.slots[name] = { component, owner }`. Names take the form `<layer>.<id>`. Each segment starts with a letter or underscore and may contain letters, digits, underscores, and hyphens. Duplicate registrations within or across plugins return `duplicate` (`registry: 'slot'`). Core treats the component as `unknown`, and the headless environment ignores it. The plugin SDK supplies React's `ComponentType<Props>` type for authors. Enumeration settings in `api.setting` may specify `valueLabels` with keys drawn from `values`.

`vm.revision` increases only for changes to non-clock state, persistent state, or settings. Loading and restoring history also produce revisions. Advancing only the clock does not trigger render projection. At the `_title` entry, the main fiber ends at the end of the section and retains its final state. Other entries still prohibit fallthrough.

## Expression API

Import from `@hoshigraph/core`. Input types `IRExpr` and `JsonValue` come from `@hoshigraph/script`.

| Export | Purpose |
|---|---|
| `evaluate(expr, env): JsonValue` | Evaluate an expression |
| `evaluateCallStatement(expr, env): void` | Evaluate a call statement without an assignment target. Only the root call additionally permits `write`. Its return value must still be JSON. |
| `resolveTarget(expr, env): ResolvedTarget` | Get `{ scope, name, path }`. Evaluate subscripts first without reading state. Keep numbers until conversion on container access. |
| `assignPath(root, path, value): JsonValue` | Return the modified root, sharing unchanged branches and leaving the input intact |
| `binary(operator, left, right): JsonValue` | Operate on evaluated operands for compound assignment. `evaluate` controls short-circuiting. |
| `equal(a, b)`, `truthy(value)`, `toText(value)` | Structural equality, truthiness, and consistent text conversion using the script package's `canonicalJson` |
| `isJsonValue(value): value is JsonValue` | Check the data returned by a registered function |
| `SeededRandom`, `mix64(bigint): bigint` | Shared random cursor and stateless mixing function |
| `RuntimeError`, `DiagnosticCode`, `DiagnosticMessages` | Structured errors and centralized English messages |

Exported types include `Effect`, `EvalFunction`, `EvalEnv`, `ResolvedTarget`, `RandomState`, `RuntimeCode`, and `RuntimeParameters`.

```ts
interface EvalFunction {
  effect: 'read' | 'random' | 'write'
  minArgs: number
  maxArgs?: number
  call(args: readonly JsonValue[]): unknown
}
interface EvalEnv {
  read(scope: 'state' | 'persistent' | 'data' | 'local', name: string): JsonValue
  fn(name: string): EvalFunction | undefined
  seed: number  // seed() reads the current snapshot's root seed
  random?: SeededRandom
  allow: 'read' | 'random'
}
```

`isJsonValue` is the same function exported by `@hoshigraph/script`, implemented in the script package's `src/ir/json.ts`.

The host binds registered functions to its context in advance and supplies valid JSON state and IR. Built-ins take precedence over registered functions of the same name. The evaluator checks function existence, effect, random cursor, and arity before evaluating arguments in order. Exceptions from the host's `read` and function callbacks propagate unchanged. Errors detected by the evaluator are `RuntimeError` instances with `code` and `params`, without source locations. The VM handles transaction rollback and node location.

JSON validation never invokes getters or `toJSON`. It rejects accessors, symbol keys, non-enumerable data properties, and extra array fields. Shared references are valid, cycles are invalid. Inputs to container helpers must satisfy the `JsonValue` data constraints.

Assignment calls `resolveTarget`, reads the root once, reads the old target for compound assignment, calls `evaluate` on the right-hand side, applies `binary` for compound assignment, calls `assignPath`, then writes the root back through the host. Plain assignment skips the old target read.

```ts
const random = new SeededRandom({ seed: 1234567, counter: 0 })
random.next()
random.int(1, 6)
random.pick(['a', 'b'])
const saved = random.state // Independent { seed, counter, streams? } snapshot
const restored = new SeededRandom(saved)
```

`seed` and `counter` are stored as nonnegative safe integers. A draw after the counter reaches its limit raises HS6015 to prevent silent precision loss. A single-value range still consumes a draw. Integer sampling uses BigInt internally. Each rejection-sampling retry advances the counter once.

## Directory

- `src/expr/values.ts` handles JSON validation, equality, truthiness, text, and container access.
- `src/expr/random.ts` implements SplitMix64 and integer rejection sampling.
- `src/expr/builtins.ts` implements the built-in functions.
- `src/expr/evaluate.ts` handles evaluation, operations, and call capability checks.
- `src/expr/assign.ts` resolves targets and writes immutable paths.
- `src/diagnostics.ts` defines runtime diagnostics.
- Adjacent `*.test.ts` files contain Chinese-language tests and fixed-seed expression tree tests.

## Diagnostics

| Code | Meaning |
|---|---|
| HS6001 | Unknown internal operator, expression, or non-call statement |
| HS6002 | Invalid operand type for an operation or built-in |
| HS6003 | Nonfinite numeric result |
| HS6004 | Division or remainder by zero |
| HS6005 | Member access or write on a value other than an array or object |
| HS6006 | Object key is neither a string nor a finite number |
| HS6007 | Array index is not a nonnegative integer |
| HS6008 | Unknown function |
| HS6009 | Wrong number of function arguments |
| HS6010 | Call effect exceeds what the current position allows |
| HS6011 | Random effect lacks a random cursor |
| HS6012 | Registered function returns non-JSON data. Includes the function name. |
| HS6013 | Collection required to be nonempty is empty |
| HS6014 | Invalid numeric bound, sample size, or weight |
| HS6015 | Invalid random state or exhausted counter |
| HS6016 | Assignment target is not rooted in a state/persistent variable |
| HS6017 | Write to a nonexistent array element |
| HS6052 | Invalid random stream name or key |
| HS6053 | Command argument expression result does not match its declared type |

## VM API

Import `Vm`, `VmOptions`, `SaveData`, `LoadResult`, `LoadReport`, `ContentId`, `GameId`, `ResolutionIssue`, `Departure`, `VmSnapshot`, `GameState`, `PersistentState`, `RuntimeDiagnostic`, `EffectRecord`, and `VmLogEntry` from `@hoshigraph/core`. State and execution position types include `Fiber`, `Frame`, `Activation`, `Wait`, `Slot`, `Timer`, `QueuedEvent`, and `BlockEvent`. JSON view types are `JsonObject`, `ReadonlyValue`, and `ReadonlyJson<T>`.

```ts
const vm = Vm.start({
  program, commands, entry: 'start', seed: 42, dev: true,
  // functions, data, slices: { stage: { initial: {} } },
  // persistent: { vars: {}, plays: {} }, read: [], rollback: 200,
  // game: { id: 'game', version: '1' }, content: { ir: 'hash', plugins: {} }, migrate,
  // stepLimit: 100_000, host: { effect(record) {}, log(entry) {} },
})
vm.input({ kind: 'action', name: 'advance' })
vm.advance(0) // Process the current tick. advance(n) skips idle ticks with no events.
const save = vm.save()
const result = Vm.load({ ...options, persistent: vm.persistent, read: vm.readIds() },
  JSON.parse(JSON.stringify(save)))
if (result.kind === 'resumed') result.vm.advance(0)
// For changed, show result.report. Call result.restart?.() only after the user chooses.
vm.rollback()
vm.rollforward()
vm.history // { back, forward }
vm.isRead('line-id')
vm.readIds() // Independent array in first-marked order
```

`stepLimit` must be a positive safe integer and defaults to 100_000. For invalid configurations, `start/load` synchronously throws `RangeError` without generating a runtime HS diagnostic.

`start` runs synchronously until a wait, end, or error. `input` only enqueues input, which `advance` processes. `status` is `running | ended | halted`. `diagnostic` includes `code/message/params/fiber/label/node/src`. The caller converts locations to files and line numbers. `state` and `persistent` are read-only typed views. `snapshot()` returns the structurally shared, committed `{ state, persistent }`, which callers must never modify. After an end or error, ordinary `input/advance` calls do nothing. A `kind: 'setting'` input still takes effect immediately.

`save()` returns `SaveData` sharing the committed `state`. The host serializes and saves persistent state, read marks, settings, and history separately. `load(options, save)` returns `resumed` or `changed` with an optional `restart()`. Format, game identity, and migration failures synchronously throw `RuntimeError`. `GameConfig.migrate` and `VmOptions.migrate` have the same signature. The `rollback` capacity must be a nonnegative safe integer (default 200, 0 disables it). Invalid configurations throw `RangeError`. `snapshot()` is reserved for internal use and structural sharing tests.

`src/plugin/types.ts` still exports plugin lifecycle types `CommandDefinition = CommandSchema & CommandLifecycle`, `CommandContext`, `MountContext`, `ReadContext`, `FunctionContext`, `Update`, `Outcome`, `Signal`, `CancelReason`, `CommandItem`, and `CommandHandler`. Only the current callback's ctx can create an `Outcome`. Omitting `run/wake` or returning `undefined` signals completion. A single registration with `createPluginHost` produces both the schema and wrapped runtime callbacks.

`ctx.update('vars', recipe)` modifies the variables object. A slice name modifies the corresponding slice. `'block'` modifies the current node's block state (initially `null`, and the recipe can return an initial value). A recipe may mutate the draft or return a replacement. `ctx.isRead(id)` queries committed read marks and those in the current step. `vars/persistent/settings/slice()/block/args/items/handlers` provide read-only values. Development mode freezes read views in place and skips already frozen subtrees. `options.data` is frozen once at construction and reads do not copy data. `FunctionDefinition.call(ctx, ...args)` receives evaluated JSON arguments. The function ctx restricts writes and randomness according to the declared effect.

Additional plugin interfaces and state types:

- The plugin host projects `CommandSchema.foreground?: boolean` and `yieldable?: boolean`. `Fiber.holdsForeground` and the `foreground` option on `park` are no longer used.
- `ctx.detach(data, { wakeAfter? })` returns a background park outcome. The timer in `ctx.park(data, { wakeAfter? })` belongs to that park.
- `CommandContext` and `MountContext` expose `emit(name, ...args)` and read-only `handlers: { id, event, args, available }[]`. Only mount's `emit` remains usable after the callback returns. UI calls go through `vm.input({ kind: 'event', target, name, args })`. Other members are valid only during the callback.
- `Signal` adds `{ kind: 'handled', event, args, handler }`. `CancelReason` adds `'event' | 'interrupt'`.
- `GameState.foreground: string[]`. `Fiber.kind` supports `main | handler | background`. Handler fibers carry `handler: { target, id, event }`. `QueuedEvent` distinguishes `input` from `event`. The target's `Wait.child.event?: BlockEvent` stores inline events.

`@when`, instance-level timed events, and gameplay fibers are outside this version's scope.

Calling `save/rollback/rollforward/prompt/emit` or reentering `input/advance` within a callback synchronously throws HS6034. The call itself leaves state intact. An uncaught exception follows normal callback error handling. For a stale UI emit, undeclared event, or invalid arguments, development mode throws to the caller. Production ignores the call and logs `stale-context` without stopping the VM. Emitting during `mount/unmount` raises HS6025.

Each VM uses its own `new Immer({ autoFreeze: dev })`. Transactions cover game state, persistent state, the random cursor, and execution position together. Host effects are sent after commit. Failed transactions never leak effects. `host.effect` receives `{ spec, duration, at, fiber, instance }`, where `at` is the originating tick. `host.log` receives records for discarded inputs, discarded timers, stale contexts, `dropped-event` (dead target), and `unhandled-event` (no matching handler). Exceptions from host sinks are isolated from game logic. If a UI callback fails, the committed transaction stands, diagnostic `params.callback` identifies `mount/unmount`, and remaining UI callbacks are skipped.

**Known limitation in Immer 11.1.21:** Direct assignment to a `__proto__` key in a plugin recipe may trigger Immer's `Object.setPrototypeOf() cannot be used on an Immer draft`. The VM wraps it as HS6021, rolls back the step, and stops without silently changing the prototype. Nested modifications and deletions under an existing own `__proto__` and ordinary `constructor` data keys work. Internal name writes use `assignPath` or computed own properties. Script variables and `endings["__proto__"]` can still be updated after a JSON save/load round trip. Object prototypes are not converted wholesale at entry.

## Plugin and VM modules

| Module | Responsibility |
|---|---|
| `src/plugin/types.ts` | Plugin definition, host, service issue, and context types |
| `src/plugin/host.ts` | Single registration entry point, services, and runtime assembly |
| `src/plugin/schema.ts` | Compile-time schema projection and safe own-property writes |
| `src/plugin/acting.ts` | Identity stack for synchronous registration boundaries |
| `src/vm/state.ts` | State, option, diagnostic, and snapshot types, initial values, and development-mode freezing |
| `src/vm/transaction.ts` | Immer working copy for both game and persistent state |
| `src/vm/values.ts` | Arguments, text runs, items, and handlers, using the script package's `textArguments` |
| `src/vm/path.ts` | Label, container, and activation chain navigation |
| `src/vm/core-ops.ts` | Single-step execution, core commands, cancellation, and child container completion |
| `src/vm/commands.ts` | Context capabilities and lifetimes, outcome ownership, and safe name writes |
| `src/vm/queue.ts` | Ordering of due candidates by `(tick, class, seq)` and the next tick with an event |
| `src/vm/events.ts` | Target resolution, deliverability, handler matching, and inline/background delivery |
| `src/vm/lock.ts` | Main fiber and lock holder, busy checks, handoff points, and interrupts |
| `src/vm/fibers.ts` | Live instance lookup, lazy activation chains, and fiber removal |
| `src/vm/save.ts` | Save envelope, report types, and JSON/shape validation |
| `src/vm/resolve.ts` | Position resolution, restart, and fiber cleanup |
| `src/vm/reconcile.ts` | Pure reconciliation of variables, persistent state, and slices |
| `src/vm/history.ts` | VM-local interaction points, departure reasons, and rollback/rollforward timeline |
| `src/vm/vm.ts` | Startup, restoration, advancement, post-commit UI, and halting on error |
| Adjacent `*.test.ts` and `test-support.ts` | Core operations, behavioral contracts, fixtures, and test plugins attached to sample schemas |

## VM diagnostics

| Code | Meaning |
|---|---|
| HS6018 | Unknown or non-string label target |
| HS6019 | Execution reached an unknown operation |
| HS6020 | Invalid internal IR or execution position, including a wildcard argument |
| HS6021 | Callback exception other than RuntimeError. Retains the callback name and original message. |
| HS6022 | Outcome created outside the current callback or another invalid non-thenable return value |
| HS6023 | Non-JSON park data, result, update value, or input, or a non-string ctx.diagnostic message |
| HS6024 | Stale ctx used in development mode |
| HS6025 | Read-only context requests mutation, randomness, or an outcome capability |
| HS6026 | Step limit exceeded for the current logical tick |
| HS6027 | Duration or logical tick is not a nonnegative safe integer |
| HS6028 | Label arity mismatch, including a jump to a parameterized label |
| HS6029 | Collection passed to for is not an array |
| HS6030 | Bottom call frame falls through and returns |
| HS6031 | enterBody/enterItem targets a nonexistent container |
| HS6032 | ctx.update targets a nonexistent slice |
| HS6033 | Any callback returns a Promise/thenable (including run/wake, cancel, mount/unmount, and registered functions) |
| HS6034 | Callback calls save/rollback/rollforward or reenters input/advance |
| HS6035 | No instance in the emitter's activation chain declares the event |
| HS6036 | Event argument count differs from the schema |
| HS6037 | A callback other than run returns detach, or a background instance returns enterBody/enterItem/detach |
| HS6038 | break/continue crosses a handler fiber's lazy target |
| HS6039 | Invalid save format or shape, with `path`. Invalid migration result paths begin with `migrate`. |
| HS6040 | Save belongs to another game, with `expected` and `actual` |
| HS6041 | Current execution identity cannot modify another plugin's slice, with `target`, `owner`, and `actor` |
| HS6042 | Call to an unavailable service's placeholder method, with `service` |
| HS6043 | Invalid recording structure, with JSON pointer `path` |
| HS6044 | Invalid answer list, with JSON pointer `path` |
| HS6045 | Invalid prompt description, with `op` and JSON pointer `path` |

An exception from `migrate` uses HS6021 with `callback: 'migrate'`. If unmount fails during rollback, restoration continues and logs `VmLogEntry.kind: 'unmount-failed'`.

## Headless execution and recording

See [plugin-sdk/testing](../plugin-sdk/README.md) for wrapper APIs for plugin authors. This module has no Node dependencies.

Additional public VM members:

| API | Return value / purpose |
|---|---|
| `vm.prompt(): PromptSite \| null` | Query the foreground interaction point. The lifecycle callback `prompt(ctx, data)` uses a mount-style read-only context. |
| `vm.waiting(): Waiting \| null` | Query the lock-holding fiber's innermost committed activation. Returns null unless running. |
| `vm.nextTick(): number \| null` | Find the earliest future timer or queue tick without creating a draft |
| `vm.emit(instance, name, ...args): Input \| undefined` | Use the UI event path and return the input actually enqueued. Returns undefined when ignored in production. |
| `vm.settings`, `ctx.settings` | Read-only logical settings. `VmOptions.settings` supplies initial values. Invalid initial values throw RangeError. |
| `VmOptions.host.operation(op)` | Observer callback after an operation takes effect. Exceptions are isolated. |

Exports `Input`, `Prompt`, `PromptSite`, `Waiting`, and `VmOperation`. `Waiting = { fiber, label, node: { id, op, src: SrcRef } \| null, wait: string \| null }`. `ContentId.data?: string` accepts the host's data table hash. Setting inputs remain available in ended/halted states.

| API | Purpose |
|---|---|
| `Recorder.start(options)`, `Recorder.load(options, save)` | Capture operations from creation. The latter returns resumed/changed, and restart returns a Recorder. |
| `recorder.vm`, `recorder.recording()` | Operate the VM and read an independent JSON recording object |
| `validateRecording(value)` | Validate the structure (HS6043) |
| `replay(recording, content, { host? }?)` | Verify each entry. `vm` is null only for a divergence where load produced no VM. |
| `stateHash(capture: StateCapture)` | Compute a structural hash of the shared committed view and this entry's effects, cached by object identity |
| `drive(vm, driver, limits?)` | Handle logical time and answers automatically, returning the result and transcript |
| `scripted(answers)`, `sequence(answers)` | Answer list for decision points / answer list for every prompt site |
| `isDecision(site)` | Identify decision points with no prompt, no default, or options |
| `parseAnswers(value)` | Validate with HS6044 and return an independent answer list |
| `applyAnswer(vm, site, answer, maxTick?)` | Apply one Answer through the public VM API and record the actual input |
| `roundTrip(options, answers, { at? }?)` | Check JSON save/load round trips at specified or all prompt sites |

Also exports `Recording`, `RecordingEntry`, `RecorderLoadResult`, `ReplayContent`, `ReplayResult`, `StateCapture`, `Answer`, `Driver`, `DriveLimits`, `DriveResult`, `TranscriptEntry`, `AnswerResult`, and `RoundTripReport`.

For prompt exceptions, `drive` preserves the RuntimeError's `code`, `params`, and `message`. It uses `vm.waiting()` to supply `fiber/label/node` and the node's actual `src`. Ordinary halted results use the VM's full diagnostic. If a wait exceeds the clock budget, the driver advances only to one tick past the limit, then reports the result in loop order. Each `roundTrip` check uses the same counting wrappers before saving and after loading. Loading at a park calls mount without calling run.

`Answer` takes four shapes: `{ option }`, `{ input }`, `{ emit: { name, args } }`, and `{ wait }`. An emit calls `vm.emit` on the current parked instance. The transcript takes `input` from its return value without enqueuing it again. `applyAnswer` converts an undefined emit result or any thrown `RuntimeError` into `stopped / invalid-answer` (including HS6024 for stale instances, HS6035 for undeclared events, HS6036 for arity, HS6023 for JSON, and HS6034 for reentry). Other exceptions propagate. Invalid names and args in answer lists use HS6044 with pointers `/N/emit/name` and `/N/emit/args`.

Structural hashing uses the single `fnv1a64` exported by the script package. Scalars hash canonical JSON. Arrays hash `[` + comma-separated child hashes + `]`. Objects sort keys and hash `{` + comma-separated `JSON.stringify(key):childHash` pairs + `}`. A module-level WeakMap caches array and object identities, relying on immutable committed state. Each capture creates a fresh root object and effects array. Structurally shared subtrees can reuse hashes.

```ts
const recorder = Recorder.start(options)
const result = drive(recorder.vm, scripted([{ option: 0 }, { wait: 'next' }]))
const file = JSON.parse(JSON.stringify(recorder.recording()))
const verified = replay(file, content)
```

| Module | Responsibility |
|---|---|
| `src/vm/prompt.ts` | Prompt description validation |
| `src/headless/types.ts` | Recording, driver, and check report types |
| `src/validate.ts` | Structural validation and JSON pointers shared by the VM and headless tools. JSON traversal uses the script package's jsonErrorPath. |
| `src/headless/validation.ts` | JSON copying and type conversion for headless tools |
| `src/headless/hash.ts` | Shared snapshot/effect capture and structural hashing cached by identity |
| `src/headless/recording.ts` | Recording structure validation |
| `src/headless/recorder.ts` | Host callback composition, deferred hashing, and coalescing advances |
| `src/headless/replay.ts` | VM creation from a recording and per-entry divergence checks |
| `src/headless/answers.ts` | Answer list validation and both drivers |
| `src/headless/drive.ts` | Individual answer application and driver loop |
| `src/headless/round-trip.ts` | Save round trips at prompt sites and run count comparison |

## Development recovery and presets

`reloadVm(oldProgram, newOptions, save, sourceLines?)` reuses `Vm.load` and returns `{ vm, report }`. `report` includes `how` (`exact` / `successor` / `label-restart` / `full-restart`), an English reason, the main fiber's position `at` (including `line` / `col` when a line table exists), and the full `load` report from the first load. Only when the innermost node disappears entirely from the new IR and its container matches exactly does recovery look for a successor in the old IR's sibling order. Newly inserted nodes are excluded and moved nodes do not count as deletions. The successor has not yet executed. If none exists, the child container completes. Mount failure triggers a full restart and reports the original diagnostic.

`VmOptions.keepDeletedVars` retains deleted `@state` variables (ordinary loads discard them by default). With `deferExecution`, load restores mounts and leaves runnable statements for the next `advance`. Both are optional recording options whose semantics carry through replay. Older recordings are unaffected. Supplied separately from `VmOptions`, `sourceLines` provides each file's UTF-16 line starts for locations in development reports.

The pure functions `patchState`, `jumpState`, and `applyPreset` leave their inputs intact. A patch replaces values by variable or slice name. A preset overlays fresh state before entry execution, with `persistent` representing the persistent variable map. All unknown `@state` / `@persistent` names are listed and rejected together. A jump accepts only parameterless labels, preserves variables, slices, and gameplay state, rebuilds the main fiber, and clears old fibers, locks, timers, and queues. `executionWhere` returns `ExecutionWhere` with fibers, call frames, activation chains (including IR command name `op`), the foreground lock, and source locations. `sourceLocation(program, src, sourceLines?)` returns `SourceLocation { file, line, col, offset }`. Lines and columns start at 1. Columns and offsets count UTF-16 code units. Without a line table, the file is treated as one line.

### History and playback driver interfaces

`Prompt.ready?: number` is a nonnegative integer engine tick from which default input advances rather than completing the current reveal. Invalid values raise HS6045. The module exports `Departure` and `BacklogEntry`. `vm.backlog()` returns `{ prompt: Prompt | null, exit: Departure | null }[]`, shares rollback capacity, and lists entries through the current cursor. The current park uses a live description. Departure saves the last description, including all text segments. An exception during capture or an invalid description stores `null` without stopping the VM. `exit` retains the first departure reason for rollforward comparisons. Loading discards previous history. At a park the loaded interaction point becomes the only entry, with a live description and `exit` set to `null`. A capacity of 0 disables history.

`rollback(steps = 1)` mounts only the target state once, skipping intermediate mounts. A step count other than a positive safe integer or insufficient history returns `false` without side effects. Recordings include the step count only when `steps > 1`. Older recordings default to 1.
