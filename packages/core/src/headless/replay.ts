import { equal, RUNTIME_VERSION, RuntimeError, Vm } from '../index'
import { Capture, stateHash } from './hash'
import { validateRecording } from './recording'
import type { ReplayContent, ReplayResult } from './types'
import { asJson } from './validation'

export function replay(
  recording: unknown,
  content: ReplayContent,
  options?: { host?: import('../index').VmOptions['host'] },
): ReplayResult {
  validateRecording(recording)
  const r = recording,
    capture = new Capture()
  if (r.game && content.game && r.game.id !== content.game.id)
    throw new RuntimeError('HS6040', { expected: content.game.id, actual: r.game.id })
  const result: ReplayResult = {
    ok: false,
    contentChanged:
      r.content && content.content ? !equal(asJson(r.content), asJson(content.content)) : null,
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
  ): ReplayResult => {
    result.divergence = {
      entry,
      op,
      tick,
      reason,
      ...(expected === undefined ? {} : { expected, actual }),
    }
    return result
  }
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
  for (const [index, entry] of r.entries.entries()) {
    if (vm.state.clock.tick !== entry.tick)
      return diverge(index, entry.op, vm.state.clock.tick, 'tick')
    switch (entry.op) {
      case 'input':
        vm.input(entry.input)
        break
      case 'advance':
        vm.advance(entry.to - entry.tick)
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
  result.ok = true
  return result
}
