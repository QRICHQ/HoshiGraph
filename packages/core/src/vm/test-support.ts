/// <reference types="node" />
import { readFileSync } from 'node:fs'
import {
  compile,
  type IRExpr,
  type IRNode,
  type IRProgram,
  type IRValue,
  type JsonValue,
} from '@hoshigraph/script'
import { samplePlugins, testEnvironment } from '@hoshigraph/script/testing'
import type { CommandDefinition } from '../plugin/types'
import type { JsonObject, Prompt, ReadonlyValue, VmOptions } from './state'
import { Vm } from './vm'

export function compiled(text: string): IRProgram {
  const result = compile({ files: [{ path: 'test.hoshi', text }], env: testEnvironment() })
  if (!result.program) throw new Error(JSON.stringify(result.diagnostics))
  return result.program
}
export function fixture(): IRProgram {
  return compiled(
    readFileSync(
      new URL('../../../../docs/syntax-stress-test/01-galgame/main.hoshi', import.meta.url),
      'utf8',
    ),
  )
}
function flatten(value: ReadonlyValue | undefined): string {
  return Array.isArray(value)
    ? value
        .map((run) =>
          typeof run === 'object' && run !== null && 'text' in run ? String(run.text) : '',
        )
        .join('')
    : ''
}
export function stubs(): {
  commands: Record<string, CommandDefinition>
  runs: Record<string, number>
  mounts: string[]
} {
  const runs: Record<string, number> = {}
  const mounts: string[] = []
  const commands: Record<string, CommandDefinition> = {}
  for (const plugin of samplePlugins)
    for (const [name, schema] of Object.entries(plugin.commands ?? {})) {
      const op = `${plugin.id}.${name}`
      commands[op] = {
        ...schema,
        run(ctx) {
          runs[op] = (runs[op] ?? 0) + 1
          if (op === 'vn.say') return ctx.park(null)
          if (op === 'vn.choice')
            return ctx.park(
              null,
              typeof ctx.args.timeout === 'number' ? { wakeAfter: ctx.args.timeout } : {},
            )
          if (op === 'vn.nvl') return ctx.enterBody()
          if (op === 'vn.input') {
            ctx.update('vars', (vars) => {
              vars[String(ctx.args.variable)] = '悠'
            })
            return ctx.done()
          }
          const transition = ctx.args.transition
          const ms =
            transition &&
            typeof transition === 'object' &&
            !Array.isArray(transition) &&
            'args' in transition &&
            Array.isArray(transition.args)
              ? Number(transition.args[0])
              : Number(ctx.args.duration ?? ctx.args.fade_in ?? ctx.args.fade ?? 0)
          ctx.effect({ op }, { duration: ms })
          return ctx.done()
        },
        wake(ctx, data, signal) {
          if (signal.kind === 'childDone' || signal.kind === 'handled') return ctx.done()
          if (
            op === 'vn.say' &&
            signal.kind === 'input' &&
            signal.input.kind === 'action' &&
            signal.input.name === 'advance'
          )
            return ctx.done()
          if (op === 'vn.choice' && signal.kind === 'timer') {
            if (!ctx.handlers.some((h) => h.event === 'timeout' && h.available)) return ctx.done()
            ctx.emit('timeout')
            return ctx.park(data)
          }
          if (op === 'vn.choice' && signal.kind === 'input' && signal.input.kind === 'choice') {
            const item = ctx.items.filter((i) => i.if && !i.spent)[Number(signal.input.index)]
            if (item) return ctx.enterItem(item.id)
          }
          return ctx.park(data)
        },
        prompt(ctx): Prompt | null {
          if (op === 'vn.say') {
            const speaker = ctx.args.speaker
            return {
              kind: 'say',
              show: {
                speaker:
                  speaker && typeof speaker === 'object' && 'name' in speaker
                    ? ((speaker.name ?? null) as JsonValue)
                    : null,
                text: flatten(ctx.args.text),
              },
              default: { kind: 'action', name: 'advance' },
            }
          }
          if (op === 'vn.choice') {
            const open = ctx.items.filter((i) => i.if && !i.spent)
            return {
              kind: 'choice',
              show: { options: open.map((i) => flatten(i.label)) },
              options: open.map((item, index) => ({
                label: flatten(item.label),
                input: { kind: 'choice', index },
              })),
            }
          }
          return null
        },
        mount() {
          mounts.push(op)
        },
      }
    }
  return { commands, runs, mounts }
}
export function node(
  id: string,
  op: string,
  args: Record<string, IRValue> = {},
  extra: Partial<IRNode> = {},
): IRNode {
  return { id, op, sig: id, args, src: { f: 0, s: 1, e: 2 }, ...extra }
}
export function program(
  body: IRNode[],
  vars: JsonObject = {},
  labels: IRProgram['labels'] = {},
): IRProgram {
  return {
    version: 1,
    files: ['test.hoshi'],
    state: vars,
    persistent: {},
    data: {},
    plugins: {},
    renames: [],
    labels: { start: { name: 'start', params: [], body, src: { f: 0, s: 0, e: 1 } }, ...labels },
  }
}
export function options(
  ir: IRProgram,
  commands: Record<string, CommandDefinition> = {},
  extra: Partial<VmOptions> = {},
): VmOptions {
  return { program: ir, commands, seed: 42, entry: 'start', dev: true, ...extra }
}
export function set(id: string, name: string, expression: IRExpr, operator = '='): IRNode {
  return node(id, 'core.set', {
    target: { expr: { var: name, scope: 'state' } },
    operator: { lit: operator },
    value: { expr: expression },
  })
}
export const end: IRNode = node('end', 'core.end')
export function lit(value: JsonValue): IRValue {
  return { lit: value }
}

/** All restore tests exercise the public save envelope and a real JSON boundary. */
export function loadVm(
  options: VmOptions,
  save: Parameters<typeof import('./vm').Vm.load>[1],
): import('./vm').Vm {
  const result = Vm.load(options, JSON.parse(JSON.stringify(save)))
  if (result.kind !== 'resumed') throw new Error(JSON.stringify(result.report))
  return result.vm
}

/** C3 stage-3g probe; replace with std-vn in stage 4 (D137). */
export function textSpeedStub(): CommandDefinition {
  return {
    foreground: true,
    run: (ctx) => ctx.park({ at: ctx.now, complete: false }),
    wake(ctx, data, signal) {
      if (signal.kind !== 'input') return ctx.park(data)
      const parked = data as { at: number; complete: boolean }
      const speed = typeof ctx.settings.textSpeed === 'number' ? ctx.settings.textSpeed : 40
      if (!parked.complete && ctx.now - parked.at < 5 * speed)
        return ctx.park({ ...parked, complete: true })
      return ctx.done()
    },
    prompt: () => ({ kind: 'say', show: 'hello', default: { kind: 'action', name: 'advance' } }),
  }
}
