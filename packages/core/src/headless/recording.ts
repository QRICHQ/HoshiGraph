import { RuntimeError } from '../diagnostics'
import { validator } from '../validate'
import type { Recording } from './types'

export function validateRecording(value: unknown): asserts value is Recording {
  const fail = (path: string): never => {
    throw new RuntimeError('HS6043', { path: path || '/' })
  }
  const v = validator(fail)
  v.json(value, '')
  const r = v.record(value, '')
  v.keys(r, ['format', 'runtime', 'game', 'content', 'options', 'initial', 'start', 'entries'], '')
  if (r.format !== 1) fail('/format')
  v.string(r.runtime, '/runtime')
  v.string(r.start, '/start')
  if (r.game !== null) {
    const g = v.record(r.game, '/game')
    v.keys(g, ['id', 'version'], '/game')
    v.string(g.id, '/game/id')
    v.string(g.version, '/game/version')
  }
  if (r.content !== null) {
    const c = v.record(r.content, '/content')
    v.keys(c, ['ir', 'data', 'characters', 'logic', 'plugins'], '/content')
    v.string(c.ir, '/content/ir')
    v.optional(c, 'logic', '/content', v.string)
    if ('data' in c) v.string(c.data, '/content/data')
    if ('characters' in c) v.string(c.characters, '/content/characters')
    for (const [key, value] of Object.entries(v.record(c.plugins, '/content/plugins')))
      v.string(value, `/content/plugins/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`)
  }
  const o = v.record(r.options, '/options')
  v.keys(
    o,
    ['seed', 'entry', 'rollback', 'stepLimit', 'dev', 'keepDeletedVars', 'deferExecution'],
    '/options',
  )
  v.integer(o.seed, '/options/seed')
  v.string(o.entry, '/options/entry')
  v.integer(o.rollback, '/options/rollback')
  v.integer(o.stepLimit, '/options/stepLimit', 1)
  v.boolean(o.dev, '/options/dev')
  for (const key of ['keepDeletedVars', 'deferExecution'])
    if (Object.hasOwn(o, key)) v.boolean(o[key], `/options/${key}`)
  const i = v.record(r.initial, '/initial')
  v.keys(i, ['persistent', 'read', 'settings', 'save', 'restart'], '/initial')
  v.record(i.persistent, '/initial/persistent')
  v.record(i.settings, '/initial/settings')
  v.array(i.read, '/initial/read').forEach((id, n) => {
    v.string(id, `/initial/read/${n}`)
  })
  if (!Object.hasOwn(i, 'save')) fail('/initial/save')
  v.boolean(i.restart, '/initial/restart')
  v.array(r.entries, '/entries').forEach((entry, n) => {
    const p = `/entries/${n}`,
      e = v.record(entry, p)
    if (!['input', 'advance', 'rollback', 'rollforward'].includes(e.op as string)) fail(`${p}/op`)
    v.keys(
      e,
      [
        'op',
        'tick',
        'hash',
        ...(e.op === 'input'
          ? ['input']
          : e.op === 'advance'
            ? ['to']
            : e.op === 'rollback'
              ? ['steps']
              : []),
      ],
      p,
    )
    v.integer(e.tick, `${p}/tick`)
    if ('hash' in e) v.string(e.hash, `${p}/hash`)
    if (e.op === 'advance') v.integer(e.to, `${p}/to`, e.tick as number)
    if (e.op === 'rollback' && 'steps' in e) v.integer(e.steps, `${p}/steps`, 1)
    if (e.op === 'input') v.input(e.input, `${p}/input`)
  })
}
