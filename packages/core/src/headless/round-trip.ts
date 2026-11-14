import { canonicalJson } from '@hoshigraph/script'
import type { CommandDefinition, VmOptions } from '../index'
import { Vm } from '../index'
import { scripted, sequence } from './answers'
import { drive } from './drive'
import type { Answer, DriveResult, RoundTripReport } from './types'
import { asJson, jsonCopy } from './validation'

function counted(options: VmOptions): { options: VmOptions; runs: Record<string, number> } {
  const runs: Record<string, number> = {}
  const commands: Record<string, CommandDefinition> = Object.fromEntries(
    Object.entries(options.commands).map(([op, command]) => [
      op,
      command.run
        ? ({
            ...command,
            run(ctx) {
              Object.defineProperty(runs, op, {
                value: (runs[op] ?? 0) + 1,
                configurable: true,
                enumerable: true,
                writable: true,
              })
              return command.run?.call(command, ctx)
            },
          } satisfies CommandDefinition)
        : command,
    ]),
  )
  return { options: { ...options, commands }, runs }
}
function resultKey(vm: Vm, result: DriveResult, runs: Record<string, number>): string {
  return canonicalJson(
    asJson({
      outcome: result.outcome,
      ending: result.ending ?? null,
      diagnostic: result.diagnostic
        ? { code: result.diagnostic.code, node: result.diagnostic.node }
        : null,
      state: vm.save().state,
      persistent: vm.persistent,
      runs,
    }),
  )
}
export function roundTrip(
  options: VmOptions,
  answers: readonly Answer[],
  check?: { at?: readonly number[] },
): RoundTripReport {
  const baseline = counted(options),
    vm = Vm.start(baseline.options)
  const result = drive(vm, scripted(answers)),
    exact = result.transcript.map((e) => e.answer)
  const expected = resultKey(vm, result, baseline.runs)
  vm.dispose()
  const points = check?.at ?? exact.map((_, index) => index)
  const failures: RoundTripReport['failures'] = []
  for (const at of points) {
    const run = counted(options),
      saving = Vm.start(run.options)
    drive(saving, sequence(exact), { answers: at })
    const save = jsonCopy(saving.save())
    const before = canonicalJson(run.runs)
    const loadOptions = {
      ...run.options,
      persistent: jsonCopy(saving.persistent) as VmOptions['persistent'],
      read: [...saving.readIds()],
      settings: jsonCopy(saving.settings) as VmOptions['settings'],
    }
    saving.dispose()
    const loaded = Vm.load(loadOptions, save)
    if (loaded.kind !== 'resumed') {
      failures.push({ at, reason: 'not-resumed', detail: JSON.stringify(loaded.report) })
      continue
    }
    if (canonicalJson(run.runs) !== before) {
      loaded.vm.dispose()
      failures.push({
        at,
        reason: 'run-on-load',
        detail: `Run counts changed during load: ${before} -> ${canonicalJson(run.runs)}`,
      })
      continue
    }
    const continued = drive(loaded.vm, sequence(exact.slice(at)))
    if (resultKey(loaded.vm, continued, run.runs) !== expected)
      failures.push({
        at,
        reason: 'differs',
        detail:
          'Outcome, ending, diagnostic, state, persistent state, or run counts differ from baseline',
      })
    loaded.vm.dispose()
  }
  return { ok: failures.length === 0, points: points.length, failures }
}
