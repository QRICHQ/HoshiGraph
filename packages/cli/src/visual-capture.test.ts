import { expect, it, vi } from 'vitest'
import { hoshi, json, project } from './test-support'

const { render } = vi.hoisted(() => ({ render: vi.fn() }))
vi.mock('@hoshigraph/dev-server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@hoshigraph/dev-server')>()),
  launchBrowser: async () => ({ close: async () => {} }),
  createCaptureServer: async () => ({
    url: 'fixture',
    diagnostics: [{ code: 'HS4101', severity: 'warning', message: 'bundle warning' }],
    close: async () => {},
  }),
  capture: render,
}))

it('measures covers using foreground imagery and reports capture diagnostics once', async () => {
  const root = await project({
    'scripts/main.hoshi': '# start\nFirst.\nSecond.\n@choice\n  - OK\n    @end\n',
    'plugins/test.ts': `export default { id:'test',setup(api){api.view({stage:()=>[
      {key:'color',src:'#abc',x:960,y:540},
      {key:'background',src:'bg',fit:'cover',x:960,y:540},
      {key:'hero',src:'hero',x:300,y:940}
    ]})} }`,
  })
  render.mockResolvedValue({
    slots: [{ slot: 'dialog', box: { x: 30, y: 10, w: 100, h: 50 } }],
    diagnostics: [],
  })
  await hoshi(root, ['run', '--headless', '--record', 'route.json'])
  const args = ['layout', '--json', '--inputs', 'route.json']
  const full = json(await hoshi(root, args))
  expect(full).toMatchObject({
    stop: { at: { line: 4 } },
    diagnostics: [],
    nodes: [{ cover: true, missing: false }, { cover: true, missing: true }, { cover: false }],
    slots: [{ slot: 'dialog', covers: ['test/hero'] }],
  })
  expect(render.mock.lastCall?.[1].frame).toHaveProperty('save')
  const arrival = json(await hoshi(root, [...args, '--tick', '0']))
  expect(arrival).toMatchObject({ stop: { at: { line: 2 } } })
  expect(render.mock.lastCall?.[1].frame).toMatchObject({ tick: 0, recording: { format: 1 } })
})
