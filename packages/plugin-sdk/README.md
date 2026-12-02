# @hoshigraph/plugin-sdk

Types, definition helpers, and headless testing tools for plugin authors.

## Definition API

From `@hoshigraph/plugin-sdk`, import `definePlugin`, `defineCommand`, and `defineGame`. The helpers preserve object identity and type inference. The package re-exports definition and lifecycle types from core, including `Prompt` and `Input`.

Runtime argument types are also re-exported from core: `CharacterValue` (`{ name, attrs }`), `CallValue` (`{ call, args }`), and `TextRun` (evaluated text runs with interpolations converted to text). When reading through `ctx`, use `ReadonlyJson<T>` to express deep read-only types.

- `plainText(text)` extracts evaluated text and interpolation, converts `{br}` to a newline, keeps only the base text of ruby, and ignores other runs. It returns an empty string if text is absent.
- `sliceOf<T>(name)` returns `read(ctx): ReadonlyJson<T>` and `update(ctx, recipe: (draft: T) => void): void`. These are typed wrappers around `ctx.slice` / `ctx.update` with no runtime shape validation. Ownership and transaction rules still apply.

Register a slot component and project its props with `api.view({ ui })` to display it during gameplay. The projection runs when game state changes. Return `null` for a slot or omit its key to hide it.

```ts
api.ui.slot('hud.bag', BagHud)
api.view({
  ui: (view) => ({ 'hud.bag': view.vars.pocket ? { items: view.vars.pocket } : null }),
})
```

## Headless testing API

Import from `@hoshigraph/plugin-sdk/testing`:

| API | Purpose |
|---|---|
| `runHeadless(setup): TestGame` | Register plugins synchronously, compile an inline script, and create a VM with recording enabled |
| `checkReplay(game): ReplayResult` | Register and compile again, then replay in a new instance |
| `checkSaveRoundTrip(setup, answers, { at? }?): RoundTripReport` | Wrap core's roundTrip |

`HeadlessSetup` accepts `script` (a string or `{ path, text }[]`), `plugins: TestPlugin[]`, and optional `characters/data/entry/seed/settings/persistent/read/rollback/dev`. A `TestPlugin` can be a definition or `{ definition, version?, dependsOn?, optionalDependsOn?, provides? }`. Development mode is enabled by default.

`TestGame`:

- Read-only `vm/state/persistent/status/ending/transcript`
- `prompt()`, `last(kind)`, `advanceUntil(kind | op | predicate?)`
- `choose(index)`, `answer(answer)`, `input(input)`, `emit(name, ...args)`, `wait(ticks | 'next')`, `drive(answers, limits?)`
- `recording()`, `replay()`.

The package also exports `Answer`, `DriveLimits`, `DriveResult`, `PromptSite`, `Recording`, `ReplayResult`, `RoundTripReport`, and `TranscriptEntry`. Each answer goes through core's driver or single-answer operation, so the playthrough transcript can be used directly for round-trip checks. `emit(name, ...args)` is equivalent to `answer({ emit: { name, args } })`. Answer lists also accept this shape. The transcript retains both the answer and the actual event input. `advanceUntil()` uses core's `isDecision(site)` to identify decision points.

## Directory layout

| Module | Responsibility |
|---|---|
| `src/index.ts` | Definition helpers, argument types, plain text extraction, and typed slice wrappers |
| `src/testing/setup.ts` | Ordered registration, diagnostic collection, inline compilation, and runtime options |
| `src/testing/index.ts` | TestGame and wrappers for replay and round-trip checks |
| Adjacent `*.test.ts` | Chinese-language tests for the API and error handling |
