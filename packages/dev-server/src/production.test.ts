import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { expect, it, onTestFinished, vi } from 'vitest'

it('excludes the debug protocol and recorder from production browser bundles', async () => {
  vi.stubEnv('NODE_ENV', 'production')
  onTestFinished(() => {
    vi.unstubAllEnvs()
  })
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    resolve: { conditions: ['@hoshigraph/source', 'module', 'browser', 'production'] },
    build: {
      write: false,
      minify: false,
      lib: {
        entry: fileURLToPath(new URL('../../runtime/src/session.ts', import.meta.url)),
        formats: ['es'],
      },
    },
  })
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((item) =>
    'output' in item ? item.output : [],
  )
  const code = outputs.map((item) => (item.type === 'chunk' ? item.code : '')).join('\n')
  expect(code).toContain('createSession')
  expect(code).not.toContain('class DebugSession')
  expect(code.includes('class Recorder')).toBe(false)
  expect(code).not.toContain('state.get')
  expect(code).not.toContain('presets.apply')
  expect(outputs.some((item) => item.fileName.includes('debug'))).toBe(false)
})
