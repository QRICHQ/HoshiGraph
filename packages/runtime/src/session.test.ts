import { type PluginDefinition, type ReadonlyJson, Vm, type VmOptions } from '@hoshigraph/core'
import { expect, it, vi } from 'vitest'
import { node, program } from '../../core/src/vm/test-support'
import { createSession } from './session'
import { createMemoryStorage, type GlobalData } from './storage'
import type { GameBundle } from './types'

function bundle(title: VmOptions['program']['labels'][string]['body'] = []): GameBundle {
  return {
    program: program(
      [node('park', 'p.wait')],
      {},
      { _title: { name: '_title', params: [], src: { f: 0, s: 0, e: 1 }, body: title } },
    ),
    entry: 'start',
    definitions: {},
    characters: {},
    data: {},
    content: { ir: 'test', plugins: {} },
    assets: {},
    screens: { splash: false, title: {} },
    gallery: { cg: [], music: [] },
    endings: [],
    plugins: [
      {
        meta: { version: '1' },
        definition: {
          id: 'p',
          setup(api) {
            api.slice('p', { initial: { value: 'initial' } })
            api.command('wait', { foreground: true, run: (ctx) => ctx.park(null) })
            api.command('scene', {
              run(ctx) {
                ctx.update('p', (draft) => {
                  if (draft && typeof draft === 'object' && !Array.isArray(draft))
                    draft.value = 'title'
                })
                return ctx.done()
              },
            })
            api.view({
              stage: (ctx) => [
                {
                  key: 'bg',
                  src: String((ctx.slice('p') as ReadonlyJson<{ value: string }>).value),
                  x: 0,
                  y: 0,
                },
              ],
            })
          },
        },
      },
    ],
  }
}
it('runs an isolated title VM, restores first, completes naturally and preserves final projections', async () => {
  const game = bundle([
    node('scene', 'p.scene'),
    node('delay', 'core.wait', { duration: { lit: 10 } }),
  ])
  const storage = createMemoryStorage()
  await storage.global.put({
    persistent: { vars: { flag: true }, plays: {} },
    read: ['old'],
    preferences: {},
    unlocks: { cg: [], endings: [], music: [] },
  })
  const session = await createSession({ game, storage, dev: true, onError: vi.fn() })
  expect(session.vm()).toBeNull()
  session.restart()
  const before = structuredClone(session.vm()?.snapshot())
  const title = session.startTitle()
  expect(title).not.toBeNull()
  const first = title?.frame(100)
  expect(first).toMatchObject({ now: 0, mode: 'restore', stage: { nodes: [{ src: 'title' }] } })
  const last = title?.frame(10)
  expect(last).toMatchObject({ now: 10, mode: 'live' })
  expect(title?.frame(500)).toEqual(last)
  expect(session.vm()?.snapshot()).toEqual(before)
  expect(session.frame(0, false)?.stage.nodes[0]?.src).toBe('initial')
  title?.dispose()
  title?.dispose()
  await session.flush()
  expect(await storage.global.get()).toMatchObject({
    read: ['old'],
    persistent: { vars: { flag: true } },
    unlocks: { cg: [], endings: [], music: [] },
  })
  await session.dispose()
})
it('clones current persistent data, starts with empty reads, and isolates title writes from global data', async () => {
  const assignment = (id: string, value: string) =>
    node(id, 'core.set', {
      target: { expr: { var: 'flag', scope: 'persistent' } },
      operator: { lit: '=' },
      value: { expr: { lit: value } },
    })
  const game = bundle([node('inspect', 'p.inspect'), assignment('title-write', 'title-only')])
  game.program.labels.start?.body.unshift(assignment('current-write', 'current'))
  const observed: unknown[] = []
  const plugin: PluginDefinition = {
    id: 'p',
    setup(api) {
      api.command('wait', { run: (ctx) => ctx.park(null) })
      api.command('inspect', {
        run(ctx) {
          observed.push(ctx.persistent.flag, ctx.isRead('old'))
          return ctx.done()
        },
      })
    },
  }
  game.plugins = [{ definition: plugin, meta: { version: '1' } }]
  const storage = createMemoryStorage()
  await storage.global.put({
    persistent: { vars: { flag: 'stored' }, plays: {} },
    read: ['old'],
    preferences: {},
    unlocks: { cg: [], endings: [], music: [] },
  })
  const session = await createSession({ game, storage, dev: true, onError: vi.fn() })
  // Before any game the title reads stored data; after returning from a game, the game's.
  session.startTitle()?.frame(0)
  expect(observed).toEqual(['stored', false])
  observed.length = 0
  session.restart()
  const title = session.startTitle()
  title?.frame(0)
  expect(observed).toEqual(['current', false])
  await session.flush()
  expect((await storage.global.get())?.persistent.vars.flag).toBe('current')
  await session.dispose()
  expect(() => title?.frame(0)).toThrow('disposed')
})
it.each([true, false])('warns once for foreground title prompts only in dev: %s', async (dev) => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const session = await createSession({
    game: bundle([node('wait', 'p.wait')]),
    storage: createMemoryStorage(),
    dev,
    onError: vi.fn(),
  })
  const title = session.startTitle()
  title?.frame(0)
  title?.frame(100)
  expect(warn).toHaveBeenCalledTimes(dev ? 1 : 0)
  await session.dispose()
  warn.mockRestore()
})
it('returns null without a title label and deduplicates, persists and protects unlocks', async () => {
  const game = bundle()
  delete game.program.labels._title
  const storage = createMemoryStorage()
  const old = { persistent: { vars: {}, plays: {} }, read: [], preferences: {} }
  await storage.global.put(old as unknown as GlobalData)
  const session = await createSession({ game, storage, dev: false, onError: vi.fn() })
  expect(session.startTitle()).toBeNull()
  expect(session.unlocks()).toEqual({ cg: [], endings: [], music: [] })
  session.unlock('cg', 'scene')
  session.unlock('cg', 'scene')
  session.unlock('endings', 'win')
  session.unlock('music', 'theme')
  const read = session.unlocks() as unknown as { cg: string[] }
  read.cg.push('external')
  await session.flush()
  expect((await storage.global.get())?.unlocks).toEqual({
    cg: ['scene'],
    endings: ['win'],
    music: ['theme'],
  })
  session.restart()
  expect(session.unlocks().cg).toEqual(['scene'])
  await session.dispose()
})

it('schedules global writes for read growth but not pure clock advances', async () => {
  vi.useFakeTimers()
  const storage = createMemoryStorage(),
    put = vi.spyOn(storage.global, 'put')
  const game = bundle()
  game.plugins = [
    {
      meta: { version: '1' },
      definition: {
        id: 'p',
        setup(api) {
          api.command('wait', {
            foreground: true,
            run: (ctx) => ctx.park(null),
            wake: (ctx) => ctx.done(),
          })
        },
      },
    },
  ]
  game.program.labels.start?.body.push(node('next', 'p.wait'))
  const session = await createSession({ game, storage, dev: true, onError: vi.fn() })
  session.restart()
  try {
    await session.flush()
    put.mockClear()
    session.frame(0, false)
    session.frame(100, false)
    await vi.advanceTimersByTimeAsync(200)
    expect(put).not.toHaveBeenCalled()
    session.vm()?.input({ kind: 'advance' })
    session.frame(0, false)
    await vi.advanceTimersByTimeAsync(200)
    expect(put).toHaveBeenCalledTimes(1)
    expect((await storage.global.get())?.read).toEqual(['park'])
    put.mockClear()
    session.unlock('cg', 'one')
    session.unlock('cg', 'one')
    await vi.advanceTimersByTimeAsync(200)
    expect(put).toHaveBeenCalledTimes(1)
    expect((await storage.global.get())?.unlocks.cg).toEqual(['one'])
  } finally {
    await session.dispose()
    vi.useRealTimers()
  }
})

it('reloads without creating a title-screen game VM and reports changed asset contents', async () => {
  const game = bundle()
  game.assets = { bg: '/assets/bg.png', removed: '/assets/removed.png' }
  game.assetHashes = { bg: 'old', removed: 'old' }
  const session = await createSession({
    game,
    storage: createMemoryStorage(),
    dev: true,
    onError: vi.fn(),
  })
  const next = bundle()
  next.assets = { bg: '/assets/bg.png', added: '/assets/new.png' }
  next.assetHashes = { bg: 'new', added: 'new' }
  next.program.state = { added: true }
  const notify = vi.fn()
  session.debug().subscribe(notify)
  expect(session.reload(next)).toMatchObject({
    how: 'exact',
    load: null,
    assets: ['added', 'bg', 'removed'],
  })
  expect(session.vm()).toBeNull()
  expect(await session.debug().call('program.outline', {})).toMatchObject({
    vars: { added: true },
    slices: ['p'],
  })
  session.restart()
  const old = session.vm()
  session.frame(0, false)
  session.frame(100, false)
  const runtime = session.runtime
  expect(session.reload(bundle()).how).toBe('exact')
  expect(session.runtime).not.toBe(runtime)
  expect(session.vm()).not.toBe(old)
  expect(session.frame(100, false)).toMatchObject({ mode: 'restore', now: 100 })
  expect(session.vm()?.history).toEqual({ back: 0, forward: 0 })
  expect(notify).toHaveBeenCalledWith(expect.objectContaining({ method: 'reloaded' }))
  expect(
    session.diagnostics([
      { code: 'HS5401', severity: 'error', message: 'Broken', file: 'main.hoshi', line: 3, col: 2 },
    ]),
  ).toContain('main.hoshi:3:2')
  expect(session.diagnostics([])).toBeNull()
  await session.dispose()
})

it('combines compile and runtime diagnostics, maps VM columns and clears runtime errors on restart', async () => {
  const game = bundle()
  const wait = node('park', 'p.wait', {}, { src: { f: 0, s: 13, e: 20 } })
  game.program = program([wait])
  game.sourceLines = { 'test.hoshi': [0, 10] }
  game.plugins = [
    {
      meta: { version: '1' },
      definition: {
        id: 'p',
        setup(api) {
          api.command('wait', {
            foreground: true,
            run: (ctx) => ctx.park(null),
            wake() {
              throw new Error('Wake failed')
            },
          })
        },
      },
    },
  ]
  const session = await createSession({
    game,
    storage: createMemoryStorage(),
    dev: true,
    onError: vi.fn(),
  })
  const notify = vi.fn()
  session.debug().subscribe(notify)
  expect(session.issues()).toEqual({ compile: [], runtime: [] })
  const compile = [
    {
      code: 'HS5401',
      severity: 'error',
      message: 'Compile failed',
      file: 'test.hoshi',
      line: 2,
      col: 1,
    },
  ]
  expect(session.diagnostics(compile)).toContain('test.hoshi:2:1: error HS5401: Compile failed')
  expect(notify).toHaveBeenLastCalledWith({
    method: 'diagnostic',
    params: { compile, runtime: [] },
  })
  session.restart()
  session.frame(0, false)
  session.vm()?.input({ kind: 'advance' })
  session.frame(0, false)
  const diagnostic = session.issues().runtime[0]
  expect(diagnostic).toMatchObject({
    code: 'HS6021',
    severity: 'error',
    file: 'test.hoshi',
    line: 2,
    col: 4,
  })
  expect(diagnostic?.message).toContain('Wake failed')
  expect(session.source(wait.src)).toEqual({ file: 'test.hoshi', line: 2, col: 4, offset: 13 })
  expect(notify).toHaveBeenLastCalledWith({
    method: 'diagnostic',
    params: { compile, runtime: [diagnostic] },
  })
  notify.mockClear()
  session.frame(0, false)
  expect(notify).not.toHaveBeenCalled()
  const reported = { code: 'HS5401', severity: 'error', message: 'Storage failed' }
  session.report(reported)
  const snapshot = session.issues()
  expect(snapshot).toEqual({ compile, runtime: [diagnostic, reported] })
  expect(notify).toHaveBeenLastCalledWith({ method: 'diagnostic', params: snapshot })
  reported.message = 'Changed outside session'
  snapshot.runtime.length = 0
  expect(session.issues().runtime).toHaveLength(2)
  expect(session.issues().runtime[1]?.message).toBe('Storage failed')
  expect(session.diagnostics([])).toBeNull()
  expect(session.issues().runtime).toHaveLength(2)
  session.diagnostics(compile)
  session.restart()
  expect(session.issues()).toEqual({ compile, runtime: [] })
  expect(notify).toHaveBeenLastCalledWith({
    method: 'diagnostic',
    params: { compile, runtime: [] },
  })
  session.frame(0, false)
  expect(session.issues().runtime).toEqual([])
  await session.dispose()
})

it.each(['start', 'load', 'reload', 'debug restore', 'title reload'] as const)(
  'clears reported runtime issues on %s while retaining compile issues',
  async (operation) => {
    const session = await createSession({
      game: bundle(),
      storage: createMemoryStorage(),
      dev: true,
      onError: vi.fn(),
    })
    if (operation !== 'start' && operation !== 'title reload') session.restart()
    const compile = [{ code: 'HS5401', severity: 'error', message: 'Compile failed' }]
    session.diagnostics(compile)
    session.report({ code: 'HS5401', severity: 'error', message: 'Shell failed' })
    const notify = vi.fn()
    session.debug().subscribe(notify)
    switch (operation) {
      case 'start':
        session.restart()
        break
      case 'load': {
        const vm = session.vm()
        if (!vm) throw new Error('Missing game VM')
        session.load(vm.save())
        break
      }
      case 'reload':
      case 'title reload':
        session.reload(bundle())
        break
      case 'debug restore':
        await session.debug().call('state.set', {})
        break
    }
    expect(session.issues()).toEqual({ compile, runtime: [] })
    expect(notify).toHaveBeenCalledWith({ method: 'diagnostic', params: { compile, runtime: [] } })
    await session.dispose()
  },
)

it('passes only VM options when starting and reloading bundles', async () => {
  const game = bundle()
  game.sourceLines = { 'test.hoshi': [0] }
  const start = vi.spyOn(Vm, 'start')
  const load = vi.spyOn(Vm, 'load')
  const session = await createSession({
    game,
    storage: createMemoryStorage(),
    dev: true,
    onError: vi.fn(),
  })
  try {
    session.restart()
    session.reload({ ...bundle(), sourceLines: { 'test.hoshi': [0, 1] } })
    for (const calls of [start.mock.calls, load.mock.calls]) {
      expect(calls.length).toBeGreaterThan(0)
      for (const [options] of calls)
        for (const key of [
          'sourceLines',
          'assets',
          'plugins',
          'definitions',
          'screens',
          'gallery',
          'endings',
        ])
          expect(options).not.toHaveProperty(key)
    }
  } finally {
    start.mockRestore()
    load.mockRestore()
    await session.dispose()
  }
})
