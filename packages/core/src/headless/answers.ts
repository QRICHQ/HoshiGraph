import { RuntimeError } from '../diagnostics'
import type { PromptSite } from '../index'
import { validator } from '../validate'
import type { Answer, Driver } from './types'
import { jsonCopy } from './validation'

export function parseAnswers(value: unknown): Answer[] {
  const fail = (path: string): never => {
    throw new RuntimeError('HS6044', { path: path || '/' })
  }
  const v = validator(fail)
  v.json(value, '')
  v.array(value, '').forEach((answer, index) => {
    const p = `/${index}`,
      a = v.record(answer, p)
    v.keys(a, ['option', 'input', 'emit', 'wait'], p)
    if (Object.keys(a).length !== 1) fail(p)
    if ('option' in a) v.integer(a.option, `${p}/option`)
    else if ('input' in a) v.input(a.input, `${p}/input`)
    else if ('emit' in a) {
      const event = v.record(a.emit, `${p}/emit`)
      v.keys(event, ['name', 'args'], `${p}/emit`)
      v.string(event.name, `${p}/emit/name`)
      v.array(event.args, `${p}/emit/args`)
    } else if (a.wait !== 'next') v.integer(a.wait, `${p}/wait`, 1)
  })
  return jsonCopy(value) as Answer[]
}
export function isDecision(site: PromptSite): boolean {
  return (
    site.prompt === null || site.prompt.options !== undefined || site.prompt.default === undefined
  )
}
export function sequence(answers: readonly Answer[]): Driver {
  let index = 0
  return () => answers[index++] ?? null
}
export function scripted(answers: readonly Answer[]): Driver {
  const next = sequence(answers)
  return (site, info) =>
    !isDecision(site) && site.prompt?.default ? { input: site.prompt.default } : next(site, info)
}
