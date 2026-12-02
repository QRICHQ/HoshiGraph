import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { createBrowserPool } from './browser'

it('reuses the browser until five idle minutes after the last visual call', async () => {
  vi.useFakeTimers()
  const close = vi.fn(async () => {})
  const launch = vi.fn(async () =>
    Object.assign(new EventEmitter(), { wsEndpoint: () => 'ws://test', close }),
  )
  const pool = createBrowserPool(launch)
  try {
    const first = pool.acquire()
    const second = pool.acquire()
    expect(launch).not.toHaveBeenCalled()
    expect(await Promise.all([pool.endpoint(), pool.endpoint()])).toEqual([
      'ws://test',
      'ws://test',
    ])
    first()
    await vi.advanceTimersByTimeAsync(300_000)
    expect(close).not.toHaveBeenCalled()
    second()
    await vi.advanceTimersByTimeAsync(299_999)
    const third = pool.acquire()
    await vi.advanceTimersByTimeAsync(1)
    third()
    await vi.advanceTimersByTimeAsync(299_999)
    expect(close).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(close).toHaveBeenCalledTimes(1)
    expect(launch).toHaveBeenCalledTimes(1)
    await pool.endpoint()
    expect(launch).toHaveBeenCalledTimes(2)
  } finally {
    pool.close()
    vi.useRealTimers()
  }
})
