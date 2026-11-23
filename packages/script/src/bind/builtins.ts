/** Core operations and language vocabulary, independent of real std-* plugins. */
import type { CommandSchema, FunctionSchema, ModifierSchema, TagSchema } from './registry'

export const coreCommands: Record<string, CommandSchema> = {
  jump: {
    flow: 'never',
    args: { target: { type: 'label', positional: 0, required: true } },
    modifiers: ['reset'],
  },
  call: { args: { target: { type: 'label', positional: 0, required: true } } },
  end: { flow: 'never', args: { ending: { type: 'string', positional: 0 } } },
  set: {},
  if: { flow: 'select', body: 'script' },
  elif: { body: 'script' },
  else: { body: 'script' },
  for: { body: 'script' },
  break: { flow: 'never' },
  continue: { flow: 'never' },
  match: { flow: 'select', body: 'clauses', items: { label: 'value', modifiers: ['if'] } },
  parallel: { flow: 'body', body: 'script' },
  wait: { args: { duration: { type: 'duration', positional: 0 } } },
  resolve: { flow: 'never', args: { value: { type: 'any', positional: 0 } } },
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
  range: { minArgs: 1, maxArgs: 2 },
  seed: { minArgs: 0, maxArgs: 0 },
  shuffle: { effect: 'random', minArgs: 1, maxArgs: 1 },
  sample: { effect: 'random', minArgs: 2, maxArgs: 2 },
  weighted: { effect: 'random', minArgs: 2, maxArgs: 2 },
  random: { effect: 'random', minArgs: 0, maxArgs: 0 },
  randint: { effect: 'random', minArgs: 2, maxArgs: 2 },
  pick: { effect: 'random', minArgs: 1, maxArgs: 1 },
  includes: { minArgs: 2, maxArgs: 2 },
}
