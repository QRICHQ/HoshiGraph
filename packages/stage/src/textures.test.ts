import { beforeEach, expect, it, vi } from 'vitest'

const assets = vi.hoisted(() => ({
  load: vi.fn(async (url: string) => ({ url })),
  unload: vi.fn(async () => {}),
}))
vi.mock('pixi.js', () => ({
  Assets: assets,
  Container: class {},
  Graphics: class {},
  Text: class {},
}))
const { TextureCache } = await import('./textures')

beforeEach(() => vi.clearAllMocks())
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve))

it('reloads invalidated names with a cache-busting URL and unloads the old texture', async () => {
  const ready = vi.fn()
  const cache = new TextureCache((name) => `/assets/${name}.png`, ready, vi.fn())
  expect(cache.get('bg')).toBeUndefined()
  await flush()
  expect(cache.get('bg')).toEqual({ url: '/assets/bg.png' })
  cache.invalidate(['bg'])
  expect(assets.unload).toHaveBeenCalledWith('/assets/bg.png')
  expect(cache.version('bg')).toBe(1)
  expect(cache.get('bg')).toBeUndefined()
  await flush()
  expect(cache.get('bg')).toEqual({ url: '/assets/bg.png?v=1' })
})

it('drops loads that finish after invalidation or disposal, and disposes everything', async () => {
  const cache = new TextureCache((name) => `/assets/${name}.png`, vi.fn(), vi.fn())
  cache.get('a')
  cache.invalidate(['a'])
  await flush()
  // The first load resolved for a superseded URL and was released, not cached.
  expect(assets.unload).toHaveBeenCalledWith('/assets/a.png')
  cache.get('a')
  cache.get('b')
  await flush()
  cache.dispose()
  expect(assets.unload).toHaveBeenCalledWith('/assets/a.png?v=1')
  expect(assets.unload).toHaveBeenCalledWith('/assets/b.png')
})
