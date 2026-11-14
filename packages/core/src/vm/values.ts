import {
  type CommandSchema,
  type IRModifier,
  type IRNode,
  type IRValue,
  type JsonValue,
  textArguments,
} from '@hoshigraph/script'
import { RuntimeError } from '../diagnostics'
import { type EvalEnv, evaluate } from '../expr/evaluate'
import { toText, truthy } from '../expr/values'
import type { Activation, GameState, JsonObject } from './state'

export type CharacterValue = { name: string; attrs: string[] }
export type CallValue = { call: string; args: JsonValue[] }
export type TextRun =
  | { text: string }
  | { tag: string; arg?: JsonValue }
  | { close: string }
  | { motion: string; args?: JsonValue[] }
  | { command: { op: string; args: JsonObject; wait?: boolean } }

export function value(ir: IRValue, env: EvalEnv): JsonValue {
  if ('lit' in ir) return ir.lit
  if ('expr' in ir) return evaluate(ir.expr, ir.reactive ? { ...env, allow: 'read' } : env)
  if ('ref' in ir)
    return ir.ref === 'character'
      ? ({ name: ir.name, attrs: ir.attrs ?? [] } satisfies CharacterValue)
      : ir.name
  if ('list' in ir) return ir.list.map((v) => value(v, env))
  if ('call' in ir)
    return { call: ir.call, args: ir.args.map((v) => value(v, env)) } satisfies CallValue
  if ('text' in ir)
    return ir.text.map((run): TextRun => {
      const read = { ...env, allow: 'read' as const }
      if ('expr' in run) return { text: toText(evaluate(run.expr, read)) }
      if ('tag' in run) return { tag: run.tag, ...(run.arg ? { arg: value(run.arg, read) } : {}) }
      if ('motion' in run)
        return {
          motion: run.motion,
          ...(run.args ? { args: run.args.map((v) => value(v, read)) } : {}),
        }
      if ('command' in run)
        return {
          command: {
            ...run.command,
            args: Object.fromEntries(
              Object.entries(run.command.args).map(([k, v]) => [k, value(v, read)]),
            ),
          },
        }
      return run
    })
  throw new RuntimeError('HS6020', { detail: 'Wildcard used as an argument' })
}
export function condition(mods: IRModifier[] | undefined, env: EvalEnv): boolean {
  return (mods ?? [])
    .filter((m) => m.name === 'if')
    .every((m) => !m.arg || truthy(evaluate(m.arg, { ...env, allow: 'read' })))
}
export function argumentsFor(
  node: IRNode,
  schema: CommandSchema,
  act: Activation,
  env: EvalEnv,
  first: boolean,
): JsonObject {
  const text = textArguments(schema)
  const saved: JsonObject = {}
  const args = Object.fromEntries(
    Object.entries(node.args).map(([name, ir]) => {
      const reactive = ('expr' in ir && ir.reactive) || schema.args?.[name]?.reactive
      const live = text.has(name) || reactive
      const result = live
        ? value(ir, { ...env, allow: 'read' })
        : first
          ? value(ir, env)
          : act.args?.[name]
      if (result === undefined)
        throw new RuntimeError('HS6020', { detail: `Missing saved argument: ${name}` })
      if (!live)
        Object.defineProperty(saved, name, {
          value: result,
          enumerable: true,
          writable: true,
          configurable: true,
        })
      return [name, result]
    }),
  )
  if (first) act.args = saved
  for (const [name, def] of Object.entries(schema.args ?? {})) {
    if (!Object.hasOwn(args, name) && def.default !== undefined)
      Object.defineProperty(args, name, {
        value: def.default,
        enumerable: true,
        configurable: true,
        writable: true,
      })
  }
  return args
}
export interface CommandItem {
  id: string
  label: JsonValue
  if: boolean
  spent: boolean
}
export function itemsFor(node: IRNode, state: GameState, env: EvalEnv): CommandItem[] {
  return (node.items ?? []).map((item) => ({
    id: item.id,
    label:
      'wildcard' in item.label ? { wildcard: true } : value(item.label, { ...env, allow: 'read' }),
    if: condition(item.mods, env),
    spent: Object.hasOwn(state.blocks, item.id) && state.blocks[item.id]?.once === true,
  }))
}

export interface CommandHandler {
  id: string
  event: string
  args: JsonValue[]
  available: boolean
}
export function handlersFor(node: IRNode, state: GameState, env: EvalEnv): CommandHandler[] {
  return (node.handlers ?? []).map((handler) => ({
    id: handler.id,
    event: handler.event,
    args: handler.args.map((arg) =>
      'wildcard' in arg ? { wildcard: true } : value(arg, { ...env, allow: 'read' }),
    ),
    available:
      !(Object.hasOwn(state.blocks, handler.id) && state.blocks[handler.id]?.once) &&
      condition(handler.mods, env),
  }))
}
