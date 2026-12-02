// @vitest-environment jsdom
import type { PluginDefinition, RenderFrame, SaveData } from '@hoshigraph/core'
import { afterEach, expect, it, vi } from 'vitest'
import { end, node, program } from '../../core/src/vm/test-support'
import { startGame } from './game'
import { createMemoryStorage } from './storage'
import type { GameBundle, GameHandle } from './types'

const mocks = vi.hoisted(() => ({
  render: vi.fn(),
  resize: vi.fn(),
  destroy: vi.fn(),
  unlock: vi.fn(),
}))
vi.mock('@hoshigraph/stage', () => ({
  Stage: {
    create: async () => ({ render: mocks.render, resize: mocks.resize, destroy: mocks.destroy }),
  },
}))
vi.mock('./howler', () => ({
  createHowlerBackend: () => ({
    unlock: mocks.unlock,
    create: () => {
      throw new Error('Unexpected audio')
    },
  }),
}))
const plugin: PluginDefinition = {
  id: 'p',
  setup(api) {
    api.setting('textSpeed', { type: 'number', default: 30, logic: true, label: 'Text speed' })
    api.setting('musicVolume', { type: 'number', default: 1, label: 'Music' })
    api.command('say', {
      foreground: true,
      run: (ctx) => ctx.park(null),
      wake: (ctx) => ctx.done(),
      prompt: (ctx) => ({
        kind: 'say',
        show: { text: ctx.node.id },
        default: { kind: 'action', name: 'advance' },
      }),
    })
  },
}
function bundle(): GameBundle {
  return {
    screens: { splash: false, title: false },
    gallery: { cg: [], music: [] },
    endings: [],
    program: program([node('one', 'p.say'), node('two', 'p.say'), end]),
    entry: 'start',
    definitions: {},
    characters: {},
    data: {},
    content: { ir: 'test', plugins: { p: '1' } },
    plugins: [{ definition: plugin, meta: { version: '1' } }],
    assets: {},
  }
}
let handle: GameHandle | undefined
afterEach(() => {
  handle?.destroy()
  handle = undefined
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  document.body.replaceChildren()
})
async function setup(game = bundle(), dev = false) {
  let callback: FrameRequestCallback = () => {}
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
    callback = fn
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  const element = document.createElement('div')
  document.body.append(element)
  const storage = createMemoryStorage()
  handle = await startGame({ element, game, storage, dev })
  const root = element.firstElementChild as HTMLElement
  const step = (time: number): void => callback(time)
  const button = (text: string): HTMLButtonElement => {
    const found = [...root.querySelectorAll('button')].find((b) => b.textContent === text)
    if (!found) throw new Error(`Missing button ${text}`)
    return found
  }
  const mode = (): RenderFrame['mode'] =>
    (mocks.render.mock.calls.at(-1)?.[0] as RenderFrame | undefined)?.mode ?? 'live'
  return { root, storage, step, button, mode, handle }
}
it('renders a view slot in the HUD layer and preserves command UI when it disappears', async () => {
  const game = bundle()
  game.program = program([node('wait', 'bag.wait')])
  game.plugins.push({
    definition: {
      id: 'bag',
      setup(api) {
        api.ui.slot('hud.bag', ({ label }: { label: string }) => label)
        api.view({
          ui: (view) => ({
            'hud.bag': view.settings.textSpeed === 0 ? null : { label: 'Inventory' },
          }),
        })
        api.command('wait', {
          run: (ctx) => ctx.park(null),
          mount: (ctx) => ctx.ui.mount('hud.bag', () => ({ label: 'Command' })),
        })
      },
    },
    meta: { version: '1' },
  })
  const { root, step, handle } = await setup(game)
  step(0)
  const selector = '.hg-layer-hud [data-hg-slot="hud.bag"]'
  const entries = root.querySelectorAll(selector)
  expect(Array.from(entries, (entry) => entry.textContent)).toEqual(['Inventory', 'Command'])
  handle.setPreference('textSpeed', 0)
  step(16)
  expect(root.querySelectorAll(selector)).toHaveLength(1)
  expect(root.querySelector(selector)).toBe(entries[1])
})
it('queues input until the next frame, clamps time, restores history once, and cleans up', async () => {
  const { root, step, mode, handle } = await setup()
  step(0)
  expect(mode()).toBe('restore')
  root.click()
  expect(handle.vm().prompt()?.node.id).toBe('one')
  step(1000)
  expect(mode()).toBe('live')
  expect(handle.vm().state.clock.tick).toBe(100)
  expect(handle.vm().prompt()?.node.id).toBe('two')
  root.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true }))
  step(1016)
  expect(mode()).toBe('restore')
  expect(handle.vm().prompt()?.node.id).toBe('one')
  step(1032)
  expect(mode()).toBe('live')
  root.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }))
  step(1048)
  expect(mode()).toBe('restore')
  expect(handle.vm().prompt()?.node.id).toBe('two')
  expect(mocks.unlock).toHaveBeenCalled()
  const vm = handle.vm()
  handle.destroy()
  handle.destroy()
  expect(() => vm.status).toThrow()
  expect(mocks.destroy).toHaveBeenCalledOnce()
  expect(root.isConnected).toBe(false)
})
it('pauses system screens, saves twelve slots, replaces the VM on load, and preserves preferences', async () => {
  const { root, storage, step, button, handle, mode } = await setup()
  step(0)
  expect(handle.vm().settings).toEqual({ textSpeed: 30 })
  handle.setPreference('textSpeed', 0)
  handle.setPreference('musicVolume', 0.2)
  expect(handle.vm().settings).toEqual({ textSpeed: 0 })
  button('存档').click()
  await Promise.resolve()
  step(16)
  expect(root.querySelectorAll('.hg-slot')).toHaveLength(12)
  const tick = handle.vm().state.clock.tick
  step(500)
  expect(handle.vm().state.clock.tick).toBe(tick)
  ;(root.querySelector('.hg-slot') as HTMLButtonElement).click()
  await vi.waitFor(async () => expect((await storage.saves.get(0))?.summary.text).toBe('one'))
  // Saving keeps the screen open on the updated slot; Escape returns to the game.
  await vi.waitFor(() => {
    step(510)
    expect(root.querySelector('.hg-slot-text')?.textContent).toBe('one')
  })
  root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  step(516)
  root.click()
  step(532)
  const old = handle.vm()
  expect(old.prompt()?.node.id).toBe('two')
  button('读档').click()
  await Promise.resolve()
  step(548)
  ;(root.querySelector('.hg-slot') as HTMLButtonElement).click()
  await vi.waitFor(() => expect(handle.vm()).not.toBe(old))
  step(564)
  expect(mode()).toBe('restore')
  expect(() => old.status).toThrow()
  expect(handle.vm().prompt()?.node.id).toBe('one')
  expect(handle.vm().settings).toEqual({ textSpeed: 0 })
  window.dispatchEvent(new Event('pagehide'))
  await vi.waitFor(async () =>
    expect((await storage.global.get())?.preferences).toEqual({
      textSpeed: 0,
      musicVolume: 0.2,
      autoDelay: 1500,
      skipUnread: false,
    }),
  )
  button('存档').click()
  step(580)
  root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  step(596)
  expect(root.querySelector('.hg-saveload')).toBeNull()
})
it('shows END and restarts with a restore frame', async () => {
  const { root, step, button, mode, handle } = await setup()
  step(0)
  root.click()
  step(16)
  root.click()
  step(32)
  expect(handle.vm().status).toBe('ended')
  expect(root.textContent).toContain('END')
  button('从头开始').click()
  step(48)
  expect(handle.vm().prompt()?.node.id).toBe('one')
  expect(mode()).toBe('restore')
  expect(root.textContent).not.toContain('END')
})

it.each([false, true])('shows the named ending with its display title: dev=%s', async (dev) => {
  const game: GameBundle = {
    ...bundle(),
    gallery: { cg: [], music: [], endings: { good: '约好了哦' } },
    endings: ['good', 'bad'],
    program: program([node('one', 'p.say'), node('end', 'core.end', { ending: { lit: 'good' } })]),
  }
  const { root, step } = await setup(game, dev)
  step(0)
  root.click()
  step(16)
  const ending = root.querySelector('.hg-ending')
  expect(ending?.querySelector('.hg-ending-title')?.textContent).toBe('约好了哦')
  expect(ending?.textContent).toContain('已达成结局 1 / 2')
  expect(ending?.querySelectorAll('li[data-current]')).toHaveLength(1)
  // The quick menu gives way to the end screen, and Escape cannot open the menu behind it.
  expect(root.querySelector('.hg-quickmenu')).toBeNull()
  root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  step(32)
  expect(root.querySelector('.hg-menu')).toBeNull()
  expect(root.querySelector('.hg-ending')).not.toBeNull()
})
it('falls back to the ending name for names on Object.prototype', async () => {
  const game: GameBundle = {
    ...bundle(),
    endings: ['toString'],
    program: program([
      node('one', 'p.say'),
      node('end', 'core.end', { ending: { lit: 'toString' } }),
    ]),
  }
  const { root, step } = await setup(game)
  step(0)
  root.click()
  step(16)
  expect(root.querySelector('.hg-ending-title')?.textContent).toBe('toString')
})

it.each([false, true])('handles changed saves without silently resuming: dev=%s', async (dev) => {
  const { root, storage, step, button, mode, handle } = await setup(bundle(), dev)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    step(0)
    const changed = JSON.parse(JSON.stringify(handle.vm().save())) as SaveData
    const activation = changed.state.fibers[0]?.frames[0]?.path[0]
    if (!activation) throw new Error('Missing saved activation')
    activation.sig = 'changed'
    await storage.saves.put(0, {
      save: changed,
      summary: { text: 'Old script', time: 'now', createdAt: 0 },
    })
    const old = handle.vm()
    button('读档').click()
    await Promise.resolve()
    step(16)
    ;(root.querySelector('.hg-slot') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(() => old.status).toThrow())
    step(32)
    if (dev) {
      expect(handle.vm()).not.toBe(old)
      expect(mode()).toBe('restore')
      expect(warn).toHaveBeenCalledWith('Save content changed:', expect.any(Object))
    } else {
      expect(root.textContent).toContain('Save content changed; cannot resume')
      button('从头开始').click()
      step(48)
      expect(handle.vm().prompt()?.node.id).toBe('one')
    }
  } finally {
    warn.mockRestore()
  }
})

it('shows halted diagnostics with the source file and keeps rollback available', async () => {
  const game = bundle()
  game.plugins = [
    {
      definition: {
        id: 'p',
        setup(api) {
          plugin.setup(api)
          api.command('fail', {
            run() {
              throw new Error('Broken command')
            },
          })
        },
      },
      meta: { version: '1' },
    },
  ]
  game.program = program([node('one', 'p.say'), node('fail', 'p.fail')])
  const { root, step, handle } = await setup(game)
  step(0)
  root.click()
  step(16)
  expect(handle.vm().status).toBe('halted')
  expect(root.textContent).toContain('Broken command')
  expect(root.textContent).toContain(handle.vm().diagnostic?.code)
  expect(root.textContent).toContain('offset')
  root.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true }))
  step(32)
  expect(handle.vm().status).toBe('running')
})

it('runs splash-free title flow: no VM before start, menu back to title, overwrite and continue', async () => {
  const game = bundle()
  game.screens = { splash: false, title: {} }
  game.title = '雨'
  const { root, step, button } = await setup(game)
  step(0)
  expect(root.querySelector('.hg-title-name')?.textContent).toBe('雨')
  expect(() => handle?.vm()).toThrow('No running game')
  expect(root.textContent).not.toContain('继续')
  button('开始游戏').click()
  step(16)
  expect(handle?.vm().prompt()?.node.id).toBe('one')
  root.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))
  step(32)
  button('存档').click()
  step(48)
  await vi.waitFor(() => expect(root.querySelectorAll('.hg-slot')).toHaveLength(12))
  ;(root.querySelector('.hg-slot') as HTMLButtonElement).click()
  await vi.waitFor(() => {
    step(64)
    expect(root.querySelector('.hg-slot-text')?.textContent).toBe('one')
  })
  // Saving over an occupied slot asks first.
  ;(root.querySelector('.hg-slot') as HTMLButtonElement).click()
  step(80)
  expect(root.querySelector('.hg-confirm')?.textContent).toContain('覆盖存档 01')
  button('取消').click()
  step(96)
  expect(root.querySelector('.hg-confirm')).toBeNull()
  root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  step(112)
  button('返回标题').click()
  step(128)
  button('确定').click()
  step(144)
  await vi.waitFor(() => {
    step(160)
    expect(root.textContent).toContain('继续')
  })
  button('继续').click()
  await vi.waitFor(() => {
    step(176)
    expect(root.querySelector('.hg-title')).toBeNull()
  })
  expect(handle?.vm().prompt()?.node.id).toBe('one')
})

it('finishes the splash on its timer and moves to the title (UI is not remounted every frame)', async () => {
  const game = bundle()
  game.screens = { splash: [{ src: 'logo', duration: 50, skippable: true }], title: {} }
  const { root, step } = await setup(game)
  for (let t = 0; t <= 48; t += 16) step(t)
  expect(root.querySelector('.hg-splash')?.textContent).toBe('logo')
  await new Promise((resolve) => setTimeout(resolve, 80))
  step(160)
  step(176)
  expect(root.querySelector('.hg-splash')).toBeNull()
  expect(root.querySelector('.hg-title')).not.toBeNull()
})
