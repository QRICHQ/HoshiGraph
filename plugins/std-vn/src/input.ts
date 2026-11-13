import { type CommandContext, type CommandDefinition, defineCommand } from '@hoshigraph/plugin-sdk'
import { plainText } from './text'

function variable(ctx: CommandContext): string {
  const name = String(ctx.args.variable)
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
    variable(ctx)
    return ctx.park(null)
  },
  wake(ctx, data, signal) {
    if (
      signal.kind !== 'input' ||
      signal.input.kind !== 'text' ||
      typeof signal.input.value !== 'string'
    )
      return ctx.park(data)
    const name = variable(ctx)
    const value = signal.input.value || plainText(ctx.args.default)
    ctx.update('vars', (vars) => {
      vars[name] = value
    })
    return ctx.done()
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
