/** Core operations and language vocabulary, independent of real std-* plugins. */
import type { CommandSchema, FunctionSchema, ModifierSchema, TagSchema } from './registry'

export const coreCommands: Record<string, CommandSchema> = {
  jump: {
    args: { target: { type: 'label', positional: 0, required: true } },
    modifiers: ['reset'],
  },
  call: { args: { target: { type: 'label', positional: 0, required: true } } },
  end: { args: { ending: { type: 'string', positional: 0 } } },
  set: {},
  if: { body: 'script' },
  elif: { body: 'script' },
  else: { body: 'script' },
  for: { body: 'script' },
  break: {},
  continue: {},
  match: { body: 'clauses', items: { label: 'value', modifiers: ['if'] } },
  parallel: { body: 'script' },
  wait: { args: { duration: { type: 'duration', positional: 0 } } },
  resolve: { args: { value: { type: 'any', positional: 0 } } },
  on: { body: 'script', modifiers: ['if', 'once', 'interrupt'] },
  state: { body: 'clauses' },
  persistent: { body: 'clauses' },
  data: {
    args: {
      name: { type: 'string', positional: 0, required: true },
      file: { type: 'string', preposition: 'from', required: true },
    },
  },
}
export const builtinModifiers: Record<string, ModifierSchema> = {
  if: { arg: 'expr' },
  once: { arg: 'none' },
  reset: { arg: 'none' },
  interrupt: { arg: 'none' },
}
export const builtinTags: Record<string, TagSchema> = {
  b: { paired: true },
  i: { paired: true },
  u: { paired: true },
  s: { paired: true },
  color: { paired: true, arg: { type: 'color', required: true } },
  size: { paired: true, arg: { type: 'number', required: true } },
  ruby: { paired: true, arg: { type: 'string', required: true } },
  w: { paired: false, arg: { type: 'duration' } },
  speed: { paired: false, arg: { type: 'number', required: true } },
  br: { paired: false },
}
export const builtinFunctions: Record<string, FunctionSchema> = {
  len: { minArgs: 1, maxArgs: 1 },
  min: { minArgs: 1 },
  max: { minArgs: 1 },
  floor: { minArgs: 1, maxArgs: 1 },
  ceil: { minArgs: 1, maxArgs: 1 },
  round: { minArgs: 1, maxArgs: 1 },
  clamp: { minArgs: 3, maxArgs: 3 },
  random: { minArgs: 0, maxArgs: 0 },
  randint: { minArgs: 2, maxArgs: 2 },
  pick: { minArgs: 1, maxArgs: 1 },
  includes: { minArgs: 2, maxArgs: 2 },
}
