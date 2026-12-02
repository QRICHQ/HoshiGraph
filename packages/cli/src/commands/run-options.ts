import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { type Answer, parseAnswers } from '@hoshigraph/core'
import { UsageError } from '../io'

export interface RunOptions {
  preset?: string
  answers?: unknown[]
  headless?: boolean
  json?: boolean
  frozen?: boolean
  from?: string
  choices?: string | number[]
  inputs?: string
  seed?: string
  record?: string
}
/** CAC coerces numeric-looking values; retain spelling for paths and integer lists. */
export function literalRunOptions<T extends RunOptions>(argv: readonly string[], options: T): T {
  const result = { ...options }
  for (const key of [
    'from',
    'choices',
    'inputs',
    'seed',
    'preset',
    'record',
    'at',
    'tick',
    'device',
    'out',
  ] as const) {
    for (const [index, arg] of argv.entries()) {
      if (arg === `--${key}`) Object.assign(result, { [key]: argv[index + 1] })
      else if (arg.startsWith(`--${key}=`))
        Object.assign(result, { [key]: arg.slice(key.length + 3) })
    }
  }
  return result
}

export async function runInputs(
  cwd: string,
  options: RunOptions,
): Promise<{ seed: number; answers: Answer[]; recording?: unknown }> {
  if (!options.headless) throw new UsageError('run requires --headless')
  if (options.choices !== undefined && options.inputs !== undefined)
    throw new UsageError('--choices and --inputs cannot be combined')
  const seed = options.seed === undefined ? 0 : Number(options.seed)
  if (!Number.isSafeInteger(seed) || seed < 0 || String(options.seed ?? '0').trim() === '')
    throw new UsageError('--seed must be a non-negative safe integer')
  if (options.answers !== undefined) {
    if (options.choices !== undefined)
      throw new UsageError('choices and answers cannot be combined')
    return { seed, answers: parseAnswers(options.answers) }
  }
  if (options.choices !== undefined) {
    const choices = Array.isArray(options.choices) ? options.choices : options.choices.split(',')
    if (!choices.every((c) => /^[1-9]\d*$/.test(String(c)) && Number.isSafeInteger(Number(c))))
      throw new UsageError('--choices must be comma-separated positive integers')
    return { seed, answers: choices.map((c) => ({ option: Number(c) - 1 })) }
  }
  if (options.inputs === undefined) return { seed, answers: [] }
  let value: unknown
  try {
    value = JSON.parse(await readFile(path.resolve(cwd, String(options.inputs)), 'utf8'))
  } catch {
    throw new UsageError(`Cannot read --inputs ${options.inputs} as JSON`)
  }
  if (Array.isArray(value)) return { seed, answers: parseAnswers(value) }
  if (options.preset !== undefined)
    throw new UsageError('A recording cannot be combined with --preset')
  if (options.from !== undefined || options.record !== undefined)
    throw new UsageError('A recording cannot be combined with --from, --choices or --record')
  return { seed, answers: [], recording: value }
}
