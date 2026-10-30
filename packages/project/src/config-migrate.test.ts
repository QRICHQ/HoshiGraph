import { expect, it } from 'vitest'
import { loadConfig } from './config'
import { tempProject, write } from './test-support'

it('配置接受并保留 migrate 函数', async () => {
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
  'migrate 非函数 %s 按 D87 报已知字段错误',
  async (value) => {
    const location = await tempProject()
    await write(location.root, 'hoshi.config.ts', `export default { migrate: ${value} }`)
    const result = await loadConfig(location)
    expect(result.config).toBeUndefined()
    expect(result.diagnostics).toMatchObject([{ code: 'HS5004', severity: 'error' }])
    expect(result.diagnostics[0]?.message).toContain('migrate')
  },
)
