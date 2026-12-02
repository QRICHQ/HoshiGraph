import { expect, it } from 'vitest'
import { loadConfig } from './config'
import { tempProject, write } from './test-support'

it('accepts and preserves a migrate function in the config', async () => {
  const location = await tempProject()
  await write(
    location.root,
    'hoshi.config.ts',
    'export default { migrate: (save, from) => ({ ...save, runtime: from }) }',
  )
  const result = await loadConfig(location)
  expect(result.diagnostics).toEqual([])
  expect(typeof result.config?.migrate).toBe('function')
})
it.each(['null', 'undefined', 'false', '1', "'migrate'", '{}', '[]'])(
  'reports a known-field error under D87 for non-function migrate value %s',
  async (value) => {
    const location = await tempProject()
    await write(location.root, 'hoshi.config.ts', `export default { migrate: ${value} }`)
    const result = await loadConfig(location)
    expect(result.config).toBeUndefined()
    expect(result.diagnostics).toMatchObject([{ code: 'HS5004', severity: 'error' }])
    expect(result.diagnostics[0]?.message).toContain('migrate')
  },
)
