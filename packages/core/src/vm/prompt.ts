import { RuntimeError } from '../diagnostics'
import { validator } from '../validate'
import type { Prompt } from './state'

export function validatePrompt(
  value: unknown,
  op: string,
): asserts value is Prompt | null | undefined {
  if (value == null) return
  const fail = (path: string): never => {
    throw new RuntimeError('HS6045', { op, path: path || '/' })
  }
  const v = validator(fail)
  v.json(value, '')
  const prompt = v.record(value, '')
  v.keys(prompt, ['kind', 'show', 'options', 'default', 'ready'], '')
  v.string(prompt.kind, '/kind')
  if (!prompt.kind) fail('/kind')
  if ('options' in prompt)
    v.array(prompt.options, '/options').forEach((option, index) => {
      const path = `/options/${index}`
      const item = v.record(option, path)
      v.keys(item, ['label', 'input'], path)
      if (!Object.hasOwn(item, 'label')) fail(`${path}/label`)
      v.input(item.input, `${path}/input`)
    })
  if (
    'ready' in prompt &&
    (typeof prompt.ready !== 'number' || !Number.isInteger(prompt.ready) || prompt.ready < 0)
  )
    fail('/ready')
  if ('default' in prompt) v.input(prompt.default, '/default')
}
