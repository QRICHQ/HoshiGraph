/**
 * VM lifecycle for the browser shell (D169): plugins, the render host, start / load / restart,
 * history, the logical clock and global persistence. No DOM, Pixi or React here; the shell
 * drives it once per animation frame and owns everything the player sees.
 */
import {
  type BacklogEntry,
  createPluginHost,
  createRenderHost,
  equal,
  isJsonValue,
  type JsonObject,
  type JsonValue,
  type PluginRuntime,
  type PromptSite,
  type ReadonlyJson,
  type Recording,
  type RenderFrame,
  type ReplayCursor,
  type SaveData,
  type SourceLocation,
  sourceLocation,
  startReplay,
  Vm,
  type VmOptions,
} from '@hoshigraph/core'
import type { DebugIssues, DebugSession, DevelopmentVm } from './debug'
import {
  logicSettings,
  materializePreferences,
  type Settings,
  sessionSettings,
  validatePreference,
} from './preferences'
import type { GameStorage, GlobalData, Unlocks } from './storage'
import type { BundleDiagnostic, GameBundle, ReloadReport } from './types'

declare global {
  interface ImportMeta {
    readonly env: { readonly DEV: boolean }
  }
}

export interface SessionOptions {
  game: GameBundle
  storage: GameStorage
  dev: boolean
  /** Asynchronous failures (storage) the shell should show. */
  onError(message: string): void
}

export interface TitleSession {
  frame(dt: number): RenderFrame
  dispose(): void
}

export interface Session {
  reload(bundle: GameBundle): ReloadReport
  diagnostics(list: BundleDiagnostic[]): string | null
  report(issue: BundleDiagnostic): void
  issues(): DebugIssues
  source(src: { f: number; s: number }): SourceLocation
  debug(): DebugSession
  recording(): import('@hoshigraph/core').Recording | null
  startTitle(): TitleSession | null
  unlock(kind: keyof Unlocks, id: string): void
  unlocks(): ReadonlyJson<Unlocks>
  readonly settings: Settings
  readonly runtime: PluginRuntime
  readonly preferences: ReadonlyJson<JsonObject>
  /**
   * The game VM; `null` until the player starts or loads a game (the title screen runs without
   * one, so opening statements never run twice), and after a failed load or restart.
   */
  vm(): Vm | null
  /** Discards the current VM and starts from the entry label. */
  restart(): void
  /** Throws when the save cannot be resumed (in dev mode a restartable save is restarted). */
  load(save: ReadonlyJson<SaveData>, carried?: Pick<VmOptions, 'persistent' | 'read'>): void
  /**
   * Capture only (D206): replaces the VM with a step-wise replay of `recording`, created and
   * ready for `replayTo`. Throws when the replay cannot create its VM.
   */
  replay(recording: Recording): ReplayCursor
  backlog(): BacklogEntry[]
  rollback(steps?: number): boolean
  playMode(): 'skip' | 'auto' | null
  setPlayMode(mode: 'skip' | 'auto' | null): void
  rollforward(): boolean
  /**
   * Advances logical time by `dt` real milliseconds (unless paused or right after a restore) and
   * returns the frame to render. The first frame after start, load or history moves is `restore`
   * and never advances, so restored state is drawn before timers or queued input move it.
   */
  frame(dt: number, paused: boolean): RenderFrame | null
  /** Runs an inline presentational command against the VM of the latest frame (D163). */
  inline(command: { op: string; args: Record<string, unknown> }): void
  setPreference(name: string, value: JsonValue): void
  /** Persists global data now. */
  flush(): Promise<void>
  dispose(): Promise<void>
}

export async function createSession(options: SessionOptions): Promise<Session> {
  const { game, storage, dev } = options
  function register(bundle: GameBundle): PluginRuntime {
    const plugins = createPluginHost()
    for (const { definition, meta } of bundle.plugins) {
      const registered = plugins.register(definition, meta)
      if (!registered.ok)
        throw new Error(`Plugin ${definition.id}: ${JSON.stringify(registered.problem)}`)
      if (dev)
        for (const issue of registered.issues)
          console.warn(`Plugin ${definition.id}: ${JSON.stringify(issue)}`)
    }
    return plugins.runtime()
  }
  let runtime = register(game)
  let settings = sessionSettings(runtime.settings)
  let global: GlobalData | undefined = await storage.global.get()
  const unlocks: Unlocks = structuredClone(global?.unlocks ?? { cg: [], endings: [], music: [] })
  const titles = new Set<TitleSession>()
  const preferences = materializePreferences(settings, global?.preferences)
  let renderHost = createRenderHost({
    runtime,
    characters: game.definitions,
    dev,
    log: (entry) => {
      if (dev) console.warn(entry.message)
    },
  })
  const seed = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0
  function vmOptions(bundle = game): VmOptions {
    return {
      program: bundle.program,
      entry: bundle.entry,
      characters: bundle.characters,
      data: bundle.data,
      content: bundle.content,
      game: bundle.game,
      migrate: bundle.migrate,
      commands: runtime.commands,
      functions: { ...runtime.functions, ...bundle.functions },
      slices: runtime.slices,
      seed,
      dev,
      settings: logicSettings(runtime.settings, preferences),
      persistent: structuredClone(
        current?.persistent ?? global?.persistent,
      ) as VmOptions['persistent'],
      read: current?.readIds() ?? global?.read,
      host: renderHost.hooks,
    }
  }
  let current: Vm | null = null
  let playMode: 'skip' | 'auto' | null = null
  let observed: {
    instance: string
    prompt: NonNullable<PromptSite['prompt']>
    tick: number
  } | null = null
  function observe(vm: Vm): PromptSite | null {
    const site = vm.prompt()
    const prompt = site?.prompt
    if (!site || !prompt?.default) observed = null
    // Compare the full JSON prompt, including ready/show: a segment change resets the fallback
    // clock, while freshly allocated but equal descriptions retain their first observed tick.
    else if (
      !observed ||
      observed.instance !== site.instance ||
      !equal({ ...observed.prompt }, { ...prompt })
    )
      observed = { instance: site.instance, prompt, tick: vm.state.clock.tick }
    return site
  }
  function stopAtBoundary(vm: Vm, site: PromptSite | null): void {
    if (
      vm.status !== 'running' ||
      (playMode === 'skip' &&
        site &&
        (!site.prompt?.default || (!vm.isRead(site.node.id) && !preferences.skipUnread)))
    ) {
      playMode = null
      observed = null
    }
  }
  let restore = true,
    fraction = 0,
    disposed = false
  let lastPersistent: Vm['persistent'] | undefined,
    lastRead = 0,
    timer: ReturnType<typeof setTimeout> | undefined,
    persistence: Promise<void> = Promise.resolve()

  function capture(): GlobalData {
    global = current
      ? {
          persistent: current.persistent,
          read: current.readIds(),
          preferences: structuredClone(preferences),
          unlocks: structuredClone(unlocks),
        }
      : {
          persistent: global?.persistent ?? { vars: {}, plays: {} },
          read: global?.read ?? [],
          preferences: structuredClone(preferences),
          unlocks: structuredClone(unlocks),
        }
    return structuredClone(global)
  }
  function flush(): Promise<void> {
    clearTimeout(timer)
    timer = undefined
    const value = capture()
    persistence = persistence
      .then(() => storage.global.put(value))
      .catch((error: unknown) => {
        if (!disposed) options.onError(`Storage error: ${message(error)}`)
      })
    return persistence
  }
  function schedule(): void {
    // A bounded debounce also persists during continuous animation and commits.
    if (timer === undefined)
      timer = setTimeout(() => {
        void flush()
      }, 200)
  }
  /** Retires the current VM before building its replacement from the latest global data. */
  function retire(): void {
    capture()
    current?.dispose()
    current = null
    playMode = null
    observed = null
  }
  function replaced(vm: Vm): void {
    current = vm
    restore = true
    fraction = 0
    clearRuntime()
    lastPersistent = vm.persistent
    lastRead = vm.readIds().length
    schedule()
  }
  let lastDiagnostic: Vm['diagnostic']
  let vmIssue: BundleDiagnostic | undefined
  let compileDiagnostics: BundleDiagnostic[] = []
  let runtimeDiagnostics: BundleDiagnostic[] = []
  let debug: DebugSession | undefined
  let development: DevelopmentVm | undefined
  function source(src: { f: number; s: number }): SourceLocation {
    return sourceLocation(game.program, src, game.sourceLines)
  }
  function issues(): DebugIssues {
    return structuredClone({ compile: compileDiagnostics, runtime: runtimeDiagnostics })
  }
  function notifyIssues(): void {
    debug?.notify('diagnostic', issues())
  }
  function clearRuntime(): void {
    runtimeDiagnostics = []
    lastDiagnostic = undefined
    vmIssue = undefined
    notifyIssues()
  }
  if (import.meta.env.DEV && dev) {
    const { DebugSession, createDevelopmentVm } = await import('./debug')
    development = createDevelopmentVm()
    debug = new DebugSession({
      vm: () => current,
      options: vmOptions,
      lines: () => game.sourceLines ?? {},
      restore(save, persistent) {
        const host = createRenderHost({ runtime, characters: game.definitions, dev })
        const loaded = (development ?? Vm).load(
          { ...vmOptions(), persistent, keepDeletedVars: true, host: host.hooks },
          save,
        )
        if (loaded.kind !== 'resumed')
          throw new Error(`Debug restore failed: ${JSON.stringify(loaded.report)}`)
        retire()
        renderHost = host
        replaced(loaded.vm)
        schedule()
      },
    })
  }
  schedule()

  return {
    recording: () => (current ? (development?.recording() ?? null) : null),
    get settings() {
      return settings
    },
    get runtime() {
      return runtime
    },
    debug() {
      if (!debug) throw new Error('Debugging is only available in development')
      return debug
    },
    diagnostics(list) {
      compileDiagnostics = structuredClone(list)
      notifyIssues()
      return compileDiagnostics.length
        ? compileDiagnostics
            .map(
              (item) =>
                `${item.file ?? ''}${item.line === undefined ? '' : `:${item.line}:${item.col ?? 1}`}: ${item.severity} ${item.code}: ${item.message}`,
            )
            .join('\n')
        : null
    },
    report(issue) {
      runtimeDiagnostics.push(structuredClone(issue))
      notifyIssues()
    },
    issues,
    source,
    reload(bundle) {
      if (!development) throw new Error('Reload is only available in development')
      if (disposed) throw new Error('Session is disposed')
      const nextRuntime = register(bundle)
      const nextSettings = sessionSettings(nextRuntime.settings)
      const oldProgram = game.program
      const save = current?.save()
      const assets = [...new Set([...Object.keys(game.assets), ...Object.keys(bundle.assets)])]
        .filter(
          (name) =>
            game.assets[name] !== bundle.assets[name] ||
            game.assetHashes?.[name] !== bundle.assetHashes?.[name],
        )
        .sort()
      const nextPreferences = materializePreferences(nextSettings, preferences)
      const nextHost = createRenderHost({
        runtime: nextRuntime,
        characters: bundle.definitions,
        dev,
        log: (entry) => {
          if (dev) console.warn(entry.message)
        },
      })
      const result = save
        ? development.reload(
            oldProgram,
            {
              ...vmOptions(bundle),
              commands: nextRuntime.commands,
              functions: { ...nextRuntime.functions, ...bundle.functions },
              slices: nextRuntime.slices,
              settings: logicSettings(nextRuntime.settings, nextPreferences),
              host: nextHost.hooks,
            },
            save,
            bundle.sourceLines,
          )
        : null
      retire()
      // The shell holds this bundle object; retain its identity while replacing optional fields too.
      for (const key of [
        'title',
        'game',
        'migrate',
        'functions',
        'assetHashes',
        'sourceLines',
      ] as const)
        if (!Object.hasOwn(bundle, key)) delete game[key]
      Object.assign(game, bundle)
      runtime = nextRuntime
      settings = nextSettings
      Object.assign(preferences, nextPreferences)
      renderHost = nextHost
      if (result) replaced(result.vm)
      else clearRuntime()
      const report: ReloadReport = result
        ? { ...result.report, assets }
        : {
            how: 'exact',
            reason: 'Content replaced; no game VM is running',
            at: null,
            load: null,
            assets,
          }
      debug?.notify('reloaded', report)
      console.info('Game reloaded:', report)
      return report
    },
    preferences,
    unlock(kind, id) {
      if (!unlocks[kind].includes(id)) {
        unlocks[kind].push(id)
        schedule()
      }
    },
    unlocks: () => structuredClone(unlocks),
    startTitle() {
      if (!Object.hasOwn(game.program.labels, '_title')) return null
      const host = createRenderHost({
        runtime,
        characters: game.definitions,
        dev,
        log: (entry) => {
          if (dev) console.warn(entry.message)
        },
      })
      const vm = Vm.start({
        ...vmOptions(),
        entry: '_title',
        rollback: 0,
        seed: crypto.getRandomValues(new Uint32Array(1))[0] ?? 0,
        persistent: structuredClone(
          current?.persistent ?? global?.persistent,
        ) as VmOptions['persistent'],
        read: [],
        host: host.hooks,
      })
      let first = true,
        remainder = 0,
        warned = false,
        closed = false
      const title: TitleSession = {
        frame(dt) {
          if (closed) throw new Error('Title session is disposed')
          if (!first) {
            const elapsed = dt + remainder
            const ticks = Math.floor(elapsed)
            remainder = elapsed - ticks
            vm.advance(ticks)
          }
          if (dev && !warned && vm.prompt() !== null) {
            warned = true
            console.warn(
              'Title VM is parked on a foreground prompt and cannot receive player input',
            )
          }
          const frame = host.frame(vm, first ? 'restore' : 'live')
          first = false
          return frame
        },
        dispose() {
          if (closed) return
          closed = true
          vm.dispose()
          titles.delete(title)
        },
      }
      titles.add(title)
      return title
    },
    vm: () => current,
    restart() {
      retire()
      replaced((development ?? Vm).start(vmOptions()))
    },
    load(save, carried) {
      retire()
      const options = vmOptions()
      if (carried?.persistent) options.persistent = structuredClone(carried.persistent)
      if (carried?.read) options.read = [...carried.read]
      const loaded = (development ?? Vm).load(options, save as SaveData)
      if (loaded.kind === 'resumed') replaced(loaded.vm)
      else if (dev && loaded.restart) {
        console.warn('Save content changed:', loaded.report)
        replaced(loaded.restart())
      } else
        throw new Error(`Save content changed; cannot resume. ${JSON.stringify(loaded.report)}`)
    },
    replay(recording) {
      retire()
      const {
        seed: _seed,
        entry: _entry,
        persistent: _persistent,
        read: _read,
        settings: _settings,
        rollback: _rollback,
        stepLimit: _stepLimit,
        dev: _dev,
        host: _host,
        ...content
      } = vmOptions()
      const cursor = startReplay(recording, content, { host: renderHost.hooks })
      cursor.step()
      if (!cursor.vm)
        throw new Error(
          `Recording cannot be replayed: ${JSON.stringify(cursor.result().divergence)}`,
        )
      replaced(cursor.vm)
      return cursor
    },
    backlog: () => current?.backlog() ?? [],
    playMode: () => playMode,
    setPlayMode(mode) {
      playMode = mode
      observed = null
    },
    rollback(steps = 1) {
      playMode = null
      observed = null
      if (!current?.rollback(steps)) return false
      restore = true
      return true
    },
    rollforward() {
      playMode = null
      observed = null
      if (!current?.rollforward()) return false
      restore = true
      return true
    },
    frame(dt, paused) {
      const vm = current
      if (!vm) return null
      const skipping = playMode === 'skip' && !paused && !restore
      let site: PromptSite | null = null
      if (!paused && playMode) {
        site = observe(vm)
        stopAtBoundary(vm, site)
      }
      if (!restore && !paused) {
        // C3.1 caps real frame time before the skip multiplier: skip can advance 1000 ticks.
        const elapsed = Math.min(100, Math.max(0, dt)) * (playMode === 'skip' ? 10 : 1) + fraction
        const ticks = Math.floor(elapsed)
        fraction = elapsed - ticks
        if (playMode === 'auto' && site?.prompt?.default && observed) {
          const now = vm.state.clock.tick
          const fire = Math.max(
            now,
            Math.ceil((site.prompt.ready ?? observed.tick) + Number(preferences.autoDelay)),
          )
          if (fire <= now + ticks) {
            vm.advance(fire - now)
            // Timers/events may replace the prompt on the way to its deadline.
            const atFire = observe(vm)
            if (
              atFire?.instance === site.instance &&
              equal({ ...atFire.prompt }, { ...site.prompt })
            ) {
              vm.input(site.prompt.default)
              vm.advance(0)
              observe(vm)
            }
            vm.advance(now + ticks - vm.state.clock.tick)
          } else vm.advance(ticks)
        } else {
          vm.advance(ticks)
          if (playMode === 'skip') {
            site = observe(vm)
            stopAtBoundary(vm, site)
            if (playMode === 'skip' && site?.prompt?.default) {
              vm.input(site.prompt.default)
              vm.advance(0)
            }
          }
        }
      } else fraction = 0
      if (!paused && playMode) stopAtBoundary(vm, observe(vm))
      const frame = renderHost.frame(vm, restore || skipping ? 'restore' : 'live')
      if (vm.diagnostic !== lastDiagnostic) {
        const diagnostic = vm.diagnostic
        runtimeDiagnostics = runtimeDiagnostics.filter((issue) => issue !== vmIssue)
        vmIssue = diagnostic
          ? { ...diagnostic, severity: 'error', ...source(diagnostic.src) }
          : undefined
        if (vmIssue) runtimeDiagnostics.push(vmIssue)
        lastDiagnostic = diagnostic
        notifyIssues()
      }
      restore = false
      const read = vm.readIds().length
      if (vm.persistent !== lastPersistent || read !== lastRead) {
        lastPersistent = vm.persistent
        lastRead = read
        schedule()
      }
      return frame
    },
    inline(command) {
      if (!current) return
      if (!isJsonValue(command.args)) throw new TypeError('Inline arguments must be JSON')
      renderHost.inline(
        { op: command.op, args: command.args as JsonObject },
        current.state.clock.tick,
      )
    },
    setPreference(name, value) {
      validatePreference(settings, name, value)
      preferences[name] = structuredClone(value)
      if (runtime.settings[name]?.logic && current) current.input({ kind: 'setting', name, value })
      schedule()
    },
    flush,
    dispose() {
      if (disposed) return persistence
      const saved = flush()
      disposed = true
      for (const title of titles) title.dispose()
      current?.dispose()
      current = null
      return saved
    },
  }
}

export function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
