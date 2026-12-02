import { RUNTIME_VERSION, RuntimeError, Vm } from '../index'
import { contentChanged } from '../vm/save'
import { Capture, stateHash } from './hash'
import { validateRecording } from './recording'
import type { ReplayContent, ReplayResult } from './types'

const seek: unique symbol = Symbol('seek')

export interface ReplayCursor {
  readonly vm: Vm | null
  readonly startTick: number
  readonly nextTick: number | null
  readonly endTick: number
  step(): boolean
  [seek](tick: number, onStep?: () => void): void
  result(): ReplayResult
}

export function startReplay(
  recording: unknown,
  content: ReplayContent,
  options?: { host?: import('../index').VmOptions['host'] },
): ReplayCursor {
  validateRecording(recording)
  const r = recording,
    capture = new Capture()
  if (r.game && content.game && r.game.id !== content.game.id)
    throw new RuntimeError('HS6040', { expected: content.game.id, actual: r.game.id })
  const result: ReplayResult = {
    ok: false,
    contentChanged: contentChanged(r.content, content.content),
    runtimeChanged: r.runtime !== RUNTIME_VERSION,
    applied: 0,
    vm: null,
  }
  const opts = {
    ...content,
    ...r.options,
    persistent: r.initial.persistent,
    read: r.initial.read,
    settings: r.initial.settings,
    host: capture.host(options?.host),
  }
  const diverge = (
    entry: number,
    op: string,
    tick: number,
    reason: NonNullable<ReplayResult['divergence']>['reason'],
    expected?: string,
    actual?: string,
  ): void => {
    result.divergence = {
      entry,
      op,
      tick,
      reason,
      ...(expected === undefined ? {} : { expected, actual }),
    }
  }
  const startTick = r.initial.restart ? 0 : (r.initial.save?.state?.clock?.tick ?? 0)
  const last = r.entries.at(-1)
  const endTick = last?.op === 'advance' ? last.to : (last?.tick ?? startTick)
  let index = -1
  let partialTick: number | undefined
  function create() {
    if (r.initial.save !== null) {
      const loaded = Vm.load(opts, r.initial.save)
      if (loaded.kind === 'resumed') {
        result.vm = loaded.vm
        if (r.initial.restart) return diverge(-1, 'load', loaded.vm.state.clock.tick, 'load')
      } else if (!r.initial.restart || !loaded.restart)
        return diverge(-1, 'load', r.initial.save.state.clock.tick, 'load')
      else result.vm = loaded.restart()
    } else result.vm = Vm.start(opts)
    const vm = result.vm
    const start = stateHash(capture.take(vm))
    if (start !== r.start) return diverge(-1, 'start', vm.state.clock.tick, 'hash', r.start, start)
  }
  function apply() {
    const entry = r.entries[index],
      vm = result.vm
    if (!entry || !vm) return
    if (vm.state.clock.tick !== (partialTick ?? entry.tick))
      return diverge(index, entry.op, vm.state.clock.tick, 'tick')
    switch (entry.op) {
      case 'input':
        vm.input(entry.input)
        break
      case 'advance':
        vm.advance(entry.to - vm.state.clock.tick)
        partialTick = undefined
        break
      case 'rollback':
        if (!vm.rollback(entry.steps)) return diverge(index, entry.op, vm.state.clock.tick, 'op')
        break
      case 'rollforward':
        if (!vm.rollforward()) return diverge(index, entry.op, vm.state.clock.tick, 'op')
    }
    const snapshot = capture.take(vm)
    if (entry.hash !== undefined) {
      const hash = stateHash(snapshot)
      if (hash !== entry.hash)
        return diverge(index, entry.op, vm.state.clock.tick, 'hash', entry.hash, hash)
    }
    result.applied++
  }
  const cursor: ReplayCursor = {
    startTick,
    endTick,
    get vm() {
      return result.vm
    },
    get nextTick() {
      if (result.divergence) return null
      if (index < 0) return startTick
      return partialTick ?? r.entries[index]?.tick ?? null
    },
    step() {
      if (this.nextTick === null) return false
      if (index === -1) create()
      else apply()
      index++
      result.ok = !result.divergence && index === r.entries.length
      return true
    },
    [seek](tick, onStep) {
      if (!Number.isSafeInteger(tick) || tick < startTick || tick > endTick)
        throw new RangeError(`Replay tick must be in [${startTick}, ${endTick}]`)
      if (result.vm && tick < result.vm.state.clock.tick)
        throw new RangeError(
          `Cannot seek backwards from tick ${result.vm.state.clock.tick} to ${tick}`,
        )
      if (index < 0) {
        this.step()
        onStep?.()
      }
      while (this.nextTick !== null && this.nextTick < tick) {
        const entry = r.entries[index],
          vm = result.vm
        if (
          entry?.op === 'advance' &&
          tick < entry.to &&
          vm &&
          vm.state.clock.tick === (partialTick ?? entry.tick)
        ) {
          vm.advance(tick - vm.state.clock.tick)
          partialTick = tick
          onStep?.()
          break
        }
        this.step()
        onStep?.()
      }
      const vm = result.vm
      if (!result.divergence && vm?.status === 'running' && vm.state.clock.tick < tick) {
        vm.advance(tick - vm.state.clock.tick)
        onStep?.()
      }
    },
    result: () => ({ ...result }),
  }
  return cursor
}

/** An explicit tick captures arrival before operations stamped with that tick. Omit it to finish. */
export function replayTo(cursor: ReplayCursor, tick?: number, onStep?: () => void): void {
  if (tick === undefined) {
    while (cursor.step()) onStep?.()
  } else cursor[seek](tick, onStep)
}

export function replay(
  recording: unknown,
  content: ReplayContent,
  options?: { host?: import('../index').VmOptions['host'] },
): ReplayResult {
  const cursor = startReplay(recording, content, options)
  replayTo(cursor)
  return cursor.result()
}
