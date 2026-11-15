import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { expect, it, onTestFinished, vi } from 'vitest'

async function productionCode(entry: string) {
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
        entry: fileURLToPath(new URL(entry, import.meta.url)),
        formats: ['es'],
      },
    },
  })
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((item) =>
    'output' in item ? item.output : [],
  )
  const code = outputs.map((item) => (item.type === 'chunk' ? item.code : '')).join('\n')
  return { code, outputs }
}

it('excludes the debug protocol and recorder from production browser bundles', async () => {
  const { code, outputs } = await productionCode('../../runtime/src/session.ts')
  expect(code).toContain('createSession')
  expect(code).not.toContain('class DebugSession')
  expect(code.includes('class Recorder')).toBe(false)
  expect(code).not.toContain('state.get')
  expect(code).not.toContain('presets.apply')
  expect(outputs.some((item) => item.fileName.includes('debug'))).toBe(false)
})

it('never bundles the debug overlay with the runtime (D175)', async () => {
  const { code } = await productionCode('../../runtime/src/index.ts')
  expect(code).toContain('startGame')
  expect(code).not.toContain('attachDevtools')
  expect(code).not.toContain('hoshi-devtools')
})
