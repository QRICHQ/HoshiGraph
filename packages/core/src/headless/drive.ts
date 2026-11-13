import { RuntimeError } from '../diagnostics'
import type { Input, PromptSite, Vm } from '../index'
import { parseAnswers } from './answers'
import type { Answer, DriveLimits, DriveResult, Driver, TranscriptEntry } from './types'
import { jsonCopy } from './validation'

export interface AnswerResult {
  entry?: TranscriptEntry
  outcome?: 'stopped' | 'stuck'
  reason?: 'invalid-answer'
  site?: PromptSite
}
/** Apply every answer kind through the VM public API, retaining the actual queued input. */
export function applyAnswer(
  vm: Vm,
  site: PromptSite,
  answer: Answer,
  maxTick: number = Infinity,
): AnswerResult {
  const tick = vm.state.clock.tick
  const value = answer
  try {
    parseAnswers([value])
  } catch {
    return { outcome: 'stopped', reason: 'invalid-answer', site }
  }
  let input: Input | undefined
  if ('option' in value) {
    input = site.prompt?.options?.[value.option]?.input
    if (!input) return { outcome: 'stopped', reason: 'invalid-answer', site }
  } else if ('input' in value) input = value.input
  else if ('emit' in value) {
    try {
      input = vm.emit(site.instance, value.emit.name, ...value.emit.args)
    } catch (error) {
      // All VM RuntimeErrors are invalid event answers; programming exceptions still propagate.
      if (!(error instanceof RuntimeError)) throw error
      return { outcome: 'stopped', reason: 'invalid-answer', site }
    }
    if (!input) return { outcome: 'stopped', reason: 'invalid-answer', site }
  }
  const entry: TranscriptEntry = jsonCopy({
    tick,
    label: site.label,
    id: site.node.id,
    op: site.node.op,
    kind: site.prompt?.kind ?? null,
    show: site.prompt?.show ?? null,
    answer: value,
    ...(input ? { input } : {}),
  })
  if (input) {
    if (!('emit' in value)) vm.input(input)
  } else if ('wait' in value) {
    const next = value.wait === 'next' ? vm.nextTick() : tick + value.wait
    if (next === null) return { outcome: 'stuck', site, entry }
    vm.advance(Math.min(next, maxTick) - tick)
  }
  return { entry }
}

export function drive(vm: Vm, driver: Driver, limits: DriveLimits = {}): DriveResult {
  const transcript: TranscriptEntry[] = [],
    start = vm.state.clock.tick
  const answers = limits.answers ?? 100_000,
    ticks = limits.ticks ?? 86_400_000
  const result = (
    outcome: DriveResult['outcome'],
    extra: Partial<DriveResult> = {},
  ): DriveResult => ({ outcome, tick: vm.state.clock.tick, transcript, ...extra })
  for (;;) {
    if (vm.status === 'running') vm.advance(0)
    if (vm.status === 'ended') return result('ended', { ending: vm.state.ended?.ending ?? null })
    if (vm.status === 'halted') return result('halted', { diagnostic: vm.diagnostic })
    if (transcript.length >= answers || vm.state.clock.tick - start > ticks) return result('limit')
    let site: PromptSite | null
    try {
      site = vm.prompt()
    } catch (error) {
      if (!(error instanceof RuntimeError)) throw error
      const position = vm.waiting()
      // prompt() only invokes a callback at an existing committed foreground node.
      if (!position?.node) throw error
      return result('error', {
        diagnostic: {
          code: error.code,
          params: error.params as object,
          message: error.message,
          fiber: position.fiber,
          label: position.label,
          node: position.node.id,
          src: position.node.src,
        },
      })
    }
    if (site) {
      const answer = driver(site, { tick: vm.state.clock.tick, next: vm.nextTick() })
      if (answer === null) return result('stopped', { reason: 'driver', site })
      const applied = applyAnswer(vm, site, answer, start + ticks + 1)
      if (applied.entry) transcript.push(applied.entry)
      if (applied.outcome)
        return result(applied.outcome, { reason: applied.reason, site: applied.site })
    } else {
      const next = vm.nextTick()
      if (next === null) return result('stuck', { waiting: vm.waiting() ?? undefined })
      vm.advance(Math.min(next, start + ticks + 1) - vm.state.clock.tick)
    }
  }
}
