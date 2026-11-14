import { PassThrough } from 'node:stream'
import { expect, it, vi } from 'vitest'
import { main } from './main'
import { hoshi, project } from './test-support'

it('hoshi dev --port 0 prints its URL and closes on SIGINT', async () => {
  const root = await project({ 'scripts/main.hoshi': '# start\nHello\n@end\n' })
  const stdout = new PassThrough(),
    stderr = new PassThrough()
  let output = '',
    errors = ''
  stdout.on('data', (data) => {
    output += String(data)
  })
  stderr.on('data', (data) => {
    errors += String(data)
  })
  const previous = process.listenerCount('SIGINT')
  const result = main(['dev', '--port', '0'], {
    cwd: root,
    stdin: new PassThrough(),
    stdout,
    stderr,
  })
  let url = ''
  try {
    await Promise.race([
      vi.waitFor(() => expect(output).toMatch(/http:\/\//), { timeout: 5000 }),
      result.then((code) => {
        throw new Error(`Dev server exited before listening (${code}): ${errors}`)
      }),
    ])
    url = output.match(/http:\/\/\S+/)?.[0] ?? ''
    expect((await fetch(url)).status).toBe(200)
  } finally {
    if (process.listenerCount('SIGINT') > previous) process.emit('SIGINT')
    await result
  }
  expect(await result).toBe(0)
  expect(process.listenerCount('SIGINT')).toBe(previous)
  await expect(fetch(url)).rejects.toThrow()
})
it.each(['-1', '65536', '1.5', '1e2', 'nope'])('rejects invalid dev port %s', async (port) => {
  const result = await hoshi('.', ['dev', '--port', port])
  expect(result.code).toBe(2)
  expect(result.stderr).toContain('error:')
})
