/** The sole argument coercion path, shared by commands, properties, tags, and events. */
import type { AstValue } from '../ast/types'
import type { IRValue } from '../ir/types'
import { type BindingContext, lookup, report } from './context'
import { labelReference } from './labels'
import type { ArgSchema } from './registry'
import { expression } from './scope'
import { bindText } from './text'

export function attributes(
  values: AstValue[],
  character: string | undefined,
  ctx: BindingContext,
  existing: string[] = [],
): string[] {
  const names: string[] = []
  const groups = character ? ctx.env.characters[character]?.groups : undefined
  const used = new Set(
    Object.entries(groups ?? {})
      .filter(([, attrs]) => existing.some((name) => attrs.includes(name)))
      .map(([group]) => group),
  )
  for (const value of values) {
    if (value.kind !== 'identifier' || value.name.includes('.') || value.name.includes('/')) {
      report(ctx, value.syntax, 'HS2104', { expected: 'attribute' })
      continue
    }
    names.push(value.name)
    if (!groups) continue
    const group = Object.entries(groups).find(([, attrs]) => attrs.includes(value.name))?.[0]
    if (!group)
      report(ctx, value.syntax, 'HS2213', { name: value.name, character: character ?? '' })
    else if (used.has(group)) report(ctx, value.syntax, 'HS2214', { group })
    else used.add(group)
  }
  return names
}
export function coerce(
  value: AstValue,
  schema: ArgSchema,
  ctx: BindingContext,
  character?: string,
  existingAttrs: string[] = [],
  tag?: string,
): IRValue {
  if (value.kind === 'error') return { lit: null }
  if (value.kind === 'expression')
    return {
      expr: expression(
        value.expression,
        ctx,
        ctx.valuePosition === 'text' || schema.type === 'text'
          ? 'text'
          : schema.reactive
            ? 'reactive'
            : 'normal',
      ),
      ...(schema.reactive ? { reactive: true as const } : {}),
    }
  const fail = (expected: string = schema.type): IRValue => {
    if (tag !== undefined) report(ctx, value.syntax, 'HS2306', { name: tag, expected })
    else report(ctx, value.syntax, 'HS2104', { expected, values: schema.values })
    return { lit: null }
  }
  const identifier = value.kind === 'identifier' ? value.name : undefined
  const plain = (): string | undefined =>
    value.kind === 'string' && value.runs.every((run) => 'text' in run)
      ? value.runs.map((run) => ('text' in run ? run.text : '')).join('')
      : undefined
  if (value.kind === 'wildcard') return schema.wildcard ? { wildcard: true } : fail('nonWildcard')
  switch (schema.type) {
    case 'text':
      if (value.kind === 'string') return { text: bindText(value.runs, ctx, character) }
      if (identifier !== undefined) return { text: [{ text: identifier }] }
      return fail()
    case 'string':
    case 'item': {
      const text = identifier ?? plain()
      return text !== undefined ? { lit: text } : fail('plainString')
    }
    case 'number':
    case 'color':
      return value.kind === schema.type ? { lit: value.value } : fail()
    case 'duration': {
      if (value.kind !== 'number' && value.kind !== 'duration') return fail()
      const ms = value.kind === 'number' ? value.value * 1000 : value.value
      if (!Number.isFinite(ms)) {
        report(ctx, value.syntax, 'HS2005', {})
        return { lit: 0 }
      }
      return { lit: value.kind === 'duration' ? ms : Math.round(ms) }
    }
    case 'bool':
      return identifier === 'true' || identifier === 'false'
        ? { lit: identifier === 'true' }
        : fail()
    case 'enum':
      return identifier !== undefined && schema.values?.includes(identifier)
        ? { lit: identifier }
        : fail()
    case 'asset':
    case 'play':
    case 'screen':
      // A color literal in an image slot is a reserved solid-color name (D162, D196).
      if (schema.type === 'asset' && schema.kind === 'image' && value.kind === 'color')
        return { ref: 'asset', name: value.value }
      if (identifier === undefined) return fail()
      if (
        ctx.env.assets &&
        !ctx.env.assets(
          schema.kind ?? (schema.type === 'asset' ? undefined : schema.type),
          identifier,
        )
      )
        report(ctx, value.syntax, 'HS2217', { name: identifier, kind: schema.type })
      return { ref: schema.type, name: identifier }
    case 'character': {
      if (identifier === undefined) return fail()
      const [name = '', ...attrs] = identifier.split('.')
      if (!Object.hasOwn(ctx.env.characters, name)) report(ctx, value.syntax, 'HS2207', { name })
      const checked = attributes(
        attrs.map((attr) => ({ kind: 'identifier', name: attr, syntax: value.syntax })),
        name,
        ctx,
      )
      return { ref: 'character', name, ...(checked.length ? { attrs: checked } : {}) }
    }
    case 'attrs':
      if (value.kind !== 'list') return fail()
      return {
        list: attributes(value.items, character, ctx, existingAttrs).map((name) => ({ lit: name })),
      }
    case 'motion':
    case 'transition': {
      if (value.kind !== 'identifier' && value.kind !== 'call') return fail()
      const local =
        schema.type === 'motion' &&
        character &&
        ctx.env.characters[character]?.motions?.includes(value.name)
      if (!local)
        lookup(
          ctx,
          ctx.env.registry[schema.type === 'motion' ? 'motions' : 'transitions'].get(value.name),
          value.syntax,
          schema.type === 'motion' ? 'HS2215' : 'HS2216',
          value.name,
        )
      return {
        call: value.name,
        args:
          value.kind === 'call'
            ? value.args.map((arg) => coerce(arg, { type: 'any' }, ctx, character, [], tag))
            : [],
      }
    }
    case 'label':
      return value.kind === 'identifier' ? labelReference(value, ctx) : fail()
    case 'shape': {
      if (value.kind !== 'call') return fail()
      const { name, args } = value
      const numbers = args.every((arg) => arg.kind === 'number')
      const valid =
        name === 'rect'
          ? args.length === 4 && numbers
          : name === 'polygon'
            ? args.length >= 6 && args.length % 2 === 0 && numbers
            : name === 'edge' &&
              args.length === 1 &&
              args[0]?.kind === 'identifier' &&
              ['top', 'bottom', 'left', 'right'].includes(args[0].name)
      if (!valid) return fail()
      return {
        call: name,
        args: args.map((arg) => coerce(arg, { type: 'any' }, ctx, character, [], tag)),
      }
    }
    case 'expr':
      return fail()
    case 'list':
      return value.kind === 'list'
        ? {
            list: value.items.map((item) =>
              coerce(item, schema.of ?? { type: 'any' }, ctx, character, [], tag),
            ),
          }
        : fail()
    case 'any':
      switch (value.kind) {
        case 'identifier':
          return {
            lit:
              value.name === 'true'
                ? true
                : value.name === 'false'
                  ? false
                  : value.name === 'null'
                    ? null
                    : value.name,
          }
        case 'number':
        case 'duration':
        case 'color':
          return { lit: value.value }
        case 'string': {
          const text = plain()
          return text === undefined ? fail('plainString') : { lit: text }
        }
        case 'list':
          return {
            list: value.items.map((v) => coerce(v, { type: 'any' }, ctx, character, [], tag)),
          }
        case 'call':
          return {
            call: value.name,
            args: value.args.map((v) => coerce(v, { type: 'any' }, ctx, character, [], tag)),
          }
      }
  }
}
/** Match labels must be literal JSON; calls and dynamic values are not patterns. */
export function matchLabel(value: AstValue, ctx: BindingContext): IRValue {
  if (value.kind === 'wildcard') return { wildcard: true }
  if (value.kind === 'expression' || value.kind === 'call' || value.kind === 'list') {
    report(ctx, value.syntax, 'HS2104', { expected: 'match' })
    return { lit: null }
  }
  return coerce(value, { type: 'any' }, ctx)
}
export function literalString(value: IRValue | undefined): string | undefined {
  return value && 'lit' in value && typeof value.lit === 'string' ? value.lit : undefined
}
