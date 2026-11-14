import {
  type Answer,
  createRenderHost,
  type DriveLimits,
  type DriveResult,
  type Driver,
  drive,
  type GameState,
  type Input,
  isDecision,
  type PersistentState,
  type PromptSite,
  type ReadonlyJson,
  Recorder,
  type Recording,
  type RenderFrame,
  type RenderHost,
  type ReplayResult,
  type RoundTripReport,
  replay,
  roundTrip,
  type SaveData,
  scripted,
  sequence,
  type TranscriptEntry,
  type Vm,
  type VmOptions,
} from '@hoshigraph/core'
import type { JsonValue } from '@hoshigraph/script'
import { type HeadlessSetup, prepare } from './setup'

export type {
  Answer,
  DriveLimits,
  DriveResult,
  PromptSite,
  Recording,
  ReplayResult,
  RoundTripReport,
  TranscriptEntry,
} from '@hoshigraph/core'
export type { HeadlessSetup, TestPlugin } from './setup'
export interface TestGame {
  readonly vm: Vm
  readonly state: ReadonlyJson<GameState>
  readonly persistent: ReadonlyJson<PersistentState>
  readonly status: Vm['status']
  readonly ending: string | null | undefined
  readonly transcript: readonly TranscriptEntry[]
  prompt(): PromptSite | null
  last(kind: string): { kind: string; show: JsonValue | null } | undefined
  advanceUntil(target?: string | ((site: PromptSite) => boolean)): PromptSite
  choose(index: number): void
  answer(a: Answer): void
  input(i: Input): void
  emit(name: string, ...args: JsonValue[]): void
  wait(ticks: number | 'next'): void
  drive(answers: readonly Answer[], limits?: DriveLimits): DriveResult
  recording(): Recording
  replay(): ReplayResult
  frame(mode?: 'live' | 'restore'): RenderFrame
  load(save: ReadonlyJson<SaveData>): void
  dispose(): void
}
class Game implements TestGame {
  vm: Vm
  private recorder: Recorder
  private readonly renderHost: RenderHost | undefined
  private readonly options: VmOptions
  private readonly entries: TranscriptEntry[] = []
  constructor(
    private readonly setup: HeadlessSetup,
    render: boolean,
  ) {
    let host: RenderHost | undefined
    const options = prepare(setup, (runtime) => {
      if (render)
        host = createRenderHost({
          runtime,
          characters: setup.definitions ?? {},
          dev: setup.dev ?? true,
        })
    })
    this.renderHost = host
    this.options = { ...options, ...(host ? { host: host.hooks } : {}) }
    this.recorder = Recorder.start(this.options)
    this.vm = this.recorder.vm
  }
  frame(mode: 'live' | 'restore' = 'live'): RenderFrame {
    if (!this.renderHost) throw new Error('Enable render: true to inspect render frames')
    return this.renderHost.frame(this.vm, mode)
  }
  dispose(): void {
    this.vm.dispose()
  }
  load(save: ReadonlyJson<SaveData>): void {
    const options = {
      ...this.options,
      persistent: this.vm.persistent as VmOptions['persistent'],
      read: [...this.vm.readIds()],
    }
    this.vm.dispose()
    const loaded = Recorder.load(options, save)
    if (loaded.kind !== 'resumed')
      throw new Error(`Save cannot resume: ${JSON.stringify(loaded.report)}`)
    this.recorder = loaded.recorder
    this.vm = this.recorder.vm
    this.entries.length = 0
    this.renderHost?.frame(this.vm, 'restore')
  }
  get state(): ReadonlyJson<GameState> {
    return this.vm.state
  }
  get persistent(): ReadonlyJson<PersistentState> {
    return this.vm.persistent
  }
  get status(): Vm['status'] {
    return this.vm.status
  }
  get ending(): string | null | undefined {
    return this.status === 'ended' ? this.state.ended?.ending : undefined
  }
  get transcript(): readonly TranscriptEntry[] {
    return this.entries
  }
  prompt(): PromptSite | null {
    return this.vm.prompt()
  }
  last(kind: string): { kind: string; show: JsonValue | null } | undefined {
    const prompt = this.prompt()?.prompt
    if (prompt?.kind === kind) return { kind, show: prompt.show ?? null }
    const entry = this.entries.findLast((e) => e.kind === kind)
    return entry ? { kind, show: entry.show } : undefined
  }
  private run(driver: Driver, limits?: DriveLimits): DriveResult {
    const result = drive(this.vm, driver, limits)
    this.entries.push(...result.transcript)
    return result
  }
  advanceUntil(target?: string | ((site: PromptSite) => boolean)): PromptSite {
    let found: PromptSite | undefined
    const result = this.run((site) => {
      const matches =
        target === undefined ||
        (typeof target === 'string'
          ? site.prompt?.kind === target || site.node.op === target
          : target(site))
      if (isDecision(site) && matches) {
        found = site
        return null
      }
      return site.prompt?.default ? { input: site.prompt.default } : null
    })
    if (found) return found
    const where = result.site ?? result.waiting ?? this.vm.waiting()
    const last = this.entries.at(-1)
    const label = where?.label ?? result.diagnostic?.label ?? last?.label ?? '<none>'
    const node = where?.node?.id ?? result.diagnostic?.node ?? last?.id ?? '<none>'
    throw new Error(`advanceUntil: ${result.outcome} at ${label}/${node} tick ${result.tick}`)
  }
  answer(answer: Answer): void {
    if ('emit' in answer && !this.prompt()) throw new Error('emit: no current prompt')
    const result = this.run(sequence([answer]), { answers: 1 })
    if (result.outcome === 'error' || result.outcome === 'stuck' || result.outcome === 'stopped')
      throw new Error(
        `answer: ${result.outcome}${result.reason ? ` (${result.reason})` : ''} at tick ${result.tick}`,
      )
  }
  choose(index: number): void {
    this.answer({ option: index })
  }
  input(input: Input): void {
    this.answer({ input })
  }
  wait(wait: number | 'next'): void {
    this.answer({ wait })
  }
  emit(name: string, ...args: JsonValue[]): void {
    this.answer({ emit: { name, args } })
  }

  drive(answers: readonly Answer[], limits?: DriveLimits): DriveResult {
    return this.run(scripted(answers), limits)
  }
  recording(): Recording {
    return this.recorder.recording()
  }
  replay(): ReplayResult {
    return replay(this.recording(), prepare(this.setup))
  }
}
export function runHeadless(setup: HeadlessSetup, options: { render?: boolean } = {}): TestGame {
  return new Game(setup, options.render ?? false)
}
export function checkReplay(game: TestGame): ReplayResult {
  return game.replay()
}
export function checkSaveRoundTrip(
  setup: HeadlessSetup,
  answers: readonly Answer[],
  check?: { at?: readonly number[] },
): RoundTripReport {
  return roundTrip(prepare(setup), answers, check)
}
