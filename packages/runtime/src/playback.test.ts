import { type JsonObject, replay } from '@hoshigraph/core'
import { expect, it, vi } from 'vitest'
import { end, node, program } from '../../core/src/vm/test-support'
import { createSession } from './session'
import { createMemoryStorage } from './storage'
import type { GameBundle } from './types'

async function playback(
  config: {
    ready?: boolean
    segments?: number
    read?: string[]
    wait?: number
    fail?: boolean
  } = {},
) {
  const inputs: { node: string; tick: number }[] = []
  const game: GameBundle = {
    program: program([
      ...(config.wait ? [node('wait', 'core.wait', { duration: { lit: config.wait } })] : []),
      node('a', 'p.say'),
      node('b', 'p.say'),
      node('choice', 'p.choice'),
      node('c', 'p.say'),
      end,
    ]),
    entry: 'start',
    definitions: {},
    characters: {},
    data: {},
    content: { ir: 'test', plugins: {} },
    assets: {},
    screens: { splash: false, title: false },
    gallery: { cg: [], music: [] },
    endings: [],
    plugins: [
      {
        meta: { version: '1' },
        definition: {
          id: 'p',
          setup(api) {
            api.setting('speed', { type: 'number', default: 30, label: 'Speed', logic: true })
            api.command('say', {
              foreground: true,
              run: (ctx) => ctx.park({ segment: 0, since: ctx.now }),
              wake(ctx, data) {
                if (config.fail) throw new Error('Wake failed')
                inputs.push({ node: ctx.node.id, tick: ctx.now })
                const segment = Number((data as JsonObject).segment) + 1
                return segment < (config.segments ?? 1)
                  ? ctx.park({ segment, since: ctx.now })
                  : ctx.done()
              },
              prompt(_ctx, data) {
                const { segment, since } = data as JsonObject
                return {
                  kind: 'say',
                  show: { segment: Number(segment) },
                  default: { kind: 'advance' },
                  ...(config.ready === false ? {} : { ready: Number(since) + 30 }),
                }
              },
            })
            api.command('choice', {
              foreground: true,
              run: (ctx) => ctx.park(null),
              wake: (ctx) => ctx.done(),
              prompt: () => ({ kind: 'choice' }),
            })
          },
        },
      },
    ],
  }
  const storage = createMemoryStorage()
  await storage.global.put({
    persistent: { vars: {}, plays: {} },
    read: config.read ?? [],
    preferences: {},
    unlocks: { cg: [], music: [], endings: [] },
  })
  const session = await createSession({ game, storage, dev: true, onError: vi.fn() })
  session.restart()
  return { session, inputs, game, storage }
}

it('merges shell settings, validates preferences and excludes them from VM settings and recording', async () => {
  const { session, storage, game } = await playback()
  expect(session.preferences).toEqual({ speed: 30, autoDelay: 1500, skipUnread: false })
  expect(session.settings.autoDelay).toEqual({
    type: 'number',
    default: 1500,
    min: 500,
    max: 5000,
    step: 100,
    label: '自动间隔（毫秒）',
    group: '播放',
  })
  expect(session.settings.skipUnread).toEqual({
    type: 'bool',
    default: false,
    label: '快进未读',
    group: '播放',
  })
  expect(session.runtime.settings).not.toHaveProperty('autoDelay')
  const before = session.recording()?.entries.length
  session.setPreference('autoDelay', 500)
  session.setPreference('skipUnread', true)
  expect(session.vm()?.settings).toEqual({ speed: 30 })
  expect(session.recording()?.initial.settings).toEqual({ speed: 30 })
  expect(session.recording()?.entries).toHaveLength(before ?? 0)
  for (const [name, value] of Object.entries({ autoDelay: 499, skipUnread: 1 }))
    expect(() => session.setPreference(name, value)).toThrow('Invalid preference')
  expect(() => session.setPreference('autoDelay', 5001)).toThrow()
  await session.flush()
  expect((await storage.global.get())?.preferences).toMatchObject({
    autoDelay: 500,
    skipUnread: true,
  })
  session.reload(game)
  expect(session.settings.autoDelay?.default).toBe(1500)
  expect(session.preferences.autoDelay).toBe(500)
  await session.dispose()
})
it.each(['autoDelay', 'skipUnread'])(
  'rejects a plugin colliding with built-in %s',
  async (name) => {
    const { session, game } = await playback()
    await session.dispose()
    game.plugins = [
      {
        meta: { version: '1' },
        definition: {
          id: 'p',
          setup(api) {
            api.setting(name, { type: 'bool', default: false, label: 'Conflict' })
          },
        },
      },
    ]
    await expect(
      createSession({ game, storage: createMemoryStorage(), dev: false, onError: vi.fn() }),
    ).rejects.toThrow(`Plugin setting ${name} conflicts`)
  },
)
it('skip stops at unread nodes and choices, or skips unread with the preference enabled', async () => {
  const { session, inputs } = await playback({ read: ['a'] })
  session.setPlayMode('skip')
  expect(session.frame(50, false)).toMatchObject({ now: 0, mode: 'restore' })
  expect(inputs).toEqual([])
  expect(session.frame(500, false)).toMatchObject({ now: 1000, mode: 'restore' })
  expect(inputs).toEqual([{ node: 'a', tick: 1000 }])
  expect(session.playMode()).toBeNull()
  session.setPlayMode('skip')
  session.frame(10, false)
  expect(inputs).toHaveLength(1)
  expect(session.playMode()).toBeNull()
  session.setPreference('skipUnread', true)
  session.setPlayMode('skip')
  session.frame(10, false)
  expect(inputs).toHaveLength(2)
  expect(session.vm()?.prompt()?.prompt?.kind).toBe('choice')
  expect(session.playMode()).toBeNull()
  await session.dispose()
})
it('skip runs promptless waits at 10x, pauses intact, and keeps fractional engine ticks', async () => {
  const { session, inputs } = await playback({ wait: 20, read: ['a', 'b'] })
  session.setPlayMode('skip')
  session.frame(10, false)
  expect(session.frame(100, true)).toMatchObject({ now: 0, mode: 'live' })
  expect(session.playMode()).toBe('skip')
  expect(session.frame(0.15, false)?.now).toBe(1)
  expect(session.frame(0.15, false)?.now).toBe(3)
  session.frame(2, false)
  expect(inputs).toEqual([{ node: 'a', tick: 23 }])
  expect(session.playMode()).toBe('skip')
  await session.dispose()
})
it.each(['skip', 'auto'] as const)(
  '%s stops after halt, rollback and rollforward',
  async (mode) => {
    const { session } = await playback({ read: ['a'], fail: true })
    session.setPreference('autoDelay', 500)
    session.setPlayMode(mode)
    session.frame(0, false)
    for (let i = 0; i < 6; i++) session.frame(100, false)
    expect(session.vm()?.status).toBe('halted')
    expect(session.playMode()).toBeNull()
    session.setPlayMode(mode)
    session.rollback()
    expect(session.playMode()).toBeNull()
    session.setPlayMode(mode)
    session.rollforward()
    expect(session.playMode()).toBeNull()
    await session.dispose()
  },
)
it('auto fires at ready + delay, advances the remainder, pauses, waits at choice and replays', async () => {
  const { session, inputs, game } = await playback()
  session.setPreference('autoDelay', 500)
  session.setPlayMode('auto')
  session.frame(100, false)
  for (let i = 0; i < 5; i++) session.frame(100, false)
  expect(inputs).toEqual([])
  expect(session.frame(100, true)?.now).toBe(500)
  expect(session.playMode()).toBe('auto')
  expect(session.frame(70, false)?.now).toBe(570)
  expect(inputs).toEqual([{ node: 'a', tick: 530 }])
  for (let i = 0; i < 5; i++) session.frame(100, false)
  expect(inputs).toEqual([
    { node: 'a', tick: 530 },
    { node: 'b', tick: 1060 },
  ])
  session.frame(100, false)
  expect(session.playMode()).toBe('auto')
  expect(inputs).toHaveLength(2)
  session.vm()?.input({ kind: 'choice' })
  session.frame(0, false)
  for (let i = 0; i < 6; i++) session.frame(100, false)
  expect(session.vm()?.status).toBe('ended')
  expect(session.playMode()).toBeNull()
  const recording = session.recording()
  expect(recording?.entries.every((entry) => ['advance', 'input'].includes(entry.op))).toBe(true)
  expect(replay(recording, { program: game.program, commands: session.runtime.commands }).ok).toBe(
    true,
  )
  await session.dispose()
})
it('auto fallback observes fresh segments of the same instance and sends at most one input per frame', async () => {
  const { session, inputs } = await playback({ ready: false, segments: 2 })
  session.setPreference('autoDelay', 500)
  session.setPlayMode('auto')
  session.frame(0, false)
  const instance = session.vm()?.prompt()?.instance
  for (let i = 0; i < 5; i++) session.frame(100, false)
  expect(inputs).toEqual([{ node: 'a', tick: 500 }])
  expect(session.vm()?.prompt()?.instance).toBe(instance)
  for (let i = 0; i < 5; i++) session.frame(100, false)
  expect(inputs).toEqual([
    { node: 'a', tick: 500 },
    { node: 'a', tick: 1000 },
  ])
  await session.dispose()
})
it('session backlog and multi-step rollback delegate to VM and keep the first restore frame frozen', async () => {
  const { session } = await playback({ read: ['a', 'b'] })
  session.frame(0, false)
  session.setPlayMode('skip')
  session.frame(1, false)
  session.frame(1, false)
  expect(session.backlog()).toEqual(session.vm()?.backlog())
  expect(session.backlog()).toHaveLength(3)
  session.setPlayMode('auto')
  expect(session.rollback(2)).toBe(true)
  expect(session.playMode()).toBeNull()
  expect(session.frame(100, false)).toMatchObject({ now: 0, mode: 'restore' })
  expect(session.backlog()).toHaveLength(1)
  const save = session.vm()?.save()
  if (!save) throw new Error('Missing save')
  session.load(save)
  expect(session.backlog()).toEqual([{ prompt: session.vm()?.prompt()?.prompt, exit: null }])
  expect(session.frame(100, false)).toMatchObject({ now: 0, mode: 'restore' })
  await session.dispose()
  expect(session.backlog()).toEqual([])
})

it('paused skip frames stay live without advancing time or remounting the scene', async () => {
  const { session, inputs } = await playback({ read: ['a'] })
  session.setPlayMode('skip')
  expect(session.frame(100, true)).toMatchObject({ now: 0, mode: 'restore' })
  const state = session.vm()?.state
  for (let i = 0; i < 3; i++) {
    expect(session.frame(100, true)).toMatchObject({ now: 0, mode: 'live' })
    expect(session.vm()?.state).toBe(state)
    expect(session.playMode()).toBe('skip')
  }
  expect(inputs).toEqual([])
  await session.dispose()
})
