import {
  type CommandContext,
  type CommandDefinition,
  defineCommand,
  type InputProps,
  plainText,
} from '@hoshigraph/plugin-sdk'

function variable(ctx: CommandContext, name: string): string {
  if (!Object.hasOwn(ctx.vars, name))
    throw new Error(`Input variable is not declared in @state: ${name}`)
  return name
}

export const input: CommandDefinition = defineCommand({
  ai: {
    description: 'Read text into an existing @state variable.',
    pitfalls: ['An empty answer uses the default text.'],
  },
  foreground: true,
  args: {
    variable: { type: 'string', positional: 0, required: true },
    prompt: { type: 'text' },
    default: { type: 'text' },
  },
  run(ctx) {
    variable(ctx, ctx.args.variable)
    return ctx.park(null)
  },
  wake(ctx, data, signal) {
    if (
      signal.kind !== 'input' ||
      signal.input.kind !== 'text' ||
      typeof signal.input.value !== 'string'
    )
      return ctx.park(data)
    const name = variable(ctx, ctx.args.variable)
    const value = signal.input.value || plainText(ctx.args.default)
    ctx.update('vars', (vars) => {
      vars[name] = value
    })
    return ctx.done()
  },
  mount(ctx) {
    const dispatch = ctx.dispatch
    ctx.ui.mount(
      'dialog.input',
      (v): InputProps => ({
        prompt: plainText(v.args.prompt),
        defaultValue: plainText(v.args.default),
        submit: (value) => dispatch({ kind: 'text', value }),
      }),
    )
  },
  prompt(ctx) {
    const value = plainText(ctx.args.default)
    return {
      kind: 'input',
      show: { prompt: plainText(ctx.args.prompt), default: value },
      default: { kind: 'text', value },
    }
  },
})
