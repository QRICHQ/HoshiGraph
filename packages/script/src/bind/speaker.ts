import type { AstArgument, AstCommand, AstValue } from '../ast/types'
import { print } from '../syntax/print'
import { SyntaxToken } from '../syntax/red'
import { type BindingContext, report } from './context'

/** Expand the candidate only after say has resolved; this is the sole raw-source fallback. */
export function speakerArguments(command: AstCommand, ctx: BindingContext): AstArgument[] {
  if (command.special?.kind !== 'speaker') return command.args
  const speaker = command.special.candidate
  const args = command.args.map((arg) => ({ ...arg }))
  const add = (name: string, value: AstValue): void => {
    args.push({ form: 'named', name, value, syntax: value.syntax })
  }
  if (speaker.quoted)
    add('name', {
      kind: 'string',
      runs: [{ text: speaker.name, syntax: speaker.prefix }],
      syntax: speaker.prefix,
    })
  else if (Object.hasOwn(ctx.env.characters, speaker.name))
    add('speaker', { kind: 'identifier', name: speaker.name, syntax: speaker.prefix })
  else {
    if (speaker.block) report(ctx, speaker.prefix, 'HS2303', { name: speaker.name })
    else {
      report(ctx, speaker.prefix, 'HS2302', { name: speaker.name })
      const siblings = speaker.prefix.parent?.children() ?? []
      const after = siblings[siblings.indexOf(speaker.prefix) + 1]
      const prefix =
        print(speaker.prefix) +
        (after instanceof SyntaxToken && after.kind === 'Whitespace' ? after.text : '')
      const textArg = args[0]
      if (textArg?.value.kind === 'string') {
        const runs = [...textArg.value.runs]
        const first = runs[0]
        if (first && 'text' in first) runs[0] = { ...first, text: prefix + first.text }
        else runs.unshift({ text: prefix, syntax: speaker.prefix })
        textArg.value = { ...textArg.value, runs }
      }
    }
    return args
  }
  if (speaker.attrs.length)
    add('attrs', { kind: 'list', items: speaker.attrs, syntax: speaker.prefix })
  if (speaker.motions.length)
    add('motions', { kind: 'list', items: speaker.motions, syntax: speaker.prefix })
  if (speaker.displayName) add('name', speaker.displayName)
  return args
}
