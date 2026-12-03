import { expect, it } from 'vitest'
import { hoshi, json, project } from './test-support'

it('locates a prompt and reports one safe-area issue per unchanged sprite along a route and replay', async () => {
  const root = await project({
    'plugins/test.ts':
      "export default {id:'test',setup(api){api.view({stage:()=>[{key:'hero',src:'absent',x:0,y:900}]})}}",
    'scripts/main.hoshi': '# start\nFirst.\nSecond.\n@choice\n  - Go\n    @end\n',
  })
  const layout = await hoshi(root, [
    'layout',
    '--json',
    '--no-ui',
    '--device',
    'phone',
    '--at',
    'start:3',
  ])
  expect(layout.code, layout.stderr || layout.stdout).toBe(0)
  expect(json(layout)).toMatchObject({
    stop: { label: 'start', at: { file: 'scripts/main.hoshi', line: 3 } },
    slots: null,
    device: { id: 'phone' },
    nodes: [{ key: 'test/hero', missing: true, outside: { safe: ['top', 'left'] } }],
    diagnostics: [{ code: 'HS4105', line: 3 }],
  })
  const run = await hoshi(root, ['run', '--json', '--headless', '--record', 'route.json'])
  expect(json(run).diagnostics).toMatchObject([{ code: 'HS4105', line: 2 }])
  expect(
    json(await hoshi(root, ['run', '--json', '--headless', '--inputs', 'route.json'])).diagnostics,
  ).toMatchObject([{ code: 'HS4105', line: 2 }])
  expect(
    json(await hoshi(root, ['layout', '--no-ui', '--json', '--inputs', 'route.json'])),
  ).toMatchObject({ stop: { at: { line: 4 } } })
  expect(
    json(
      await hoshi(root, ['layout', '--no-ui', '--json', '--inputs', 'route.json', '--tick', '0']),
    ),
  ).toMatchObject({ stop: { at: { line: 2 }, tick: 0 } })
  expect((await hoshi(root, ['layout', '--at', 'start:6', '--no-ui'])).stderr).toContain(
    'scripts/main.hoshi:4',
  )
})

it('answers prompts in a called file and stops after returning to the target file', async () => {
  const root = await project({
    'scripts/main.hoshi': '# start\nFirst.\n@call visit\nBack home.\n@end\n',
    'scripts/visit.hoshi': '# visit\nAway.\n@choice\n  - OK\n    Going home.\n',
  })
  const args = ['layout', '--at', 'start:4', '--no-ui']
  const blocked = await hoshi(root, args)
  expect(blocked.stderr, blocked.stdout).toContain('scripts/visit.hoshi:3')
  expect(blocked.stderr, blocked.stdout).toContain('start:4')
  expect(json(await hoshi(root, [...args, '--json', '--choices', '1']))).toMatchObject({
    stop: { label: 'start', at: { file: 'scripts/main.hoshi', line: 4 } },
  })
  const ended = await hoshi(root, ['layout', '--at', 'start:8', '--no-ui', '--choices', '1'])
  expect(ended.stderr).toContain('scripts/main.hoshi:4')
  expect(ended.stderr).toContain('start:8')
})
it.each(['off', 'error'] as const)(
  'honors configured HS4105 level %s at a capture stop',
  async (level) => {
    const root = await project({
      'hoshi.config.ts': `export default {plugins:['@hoshigraph/plugin-std-vn'],lint:{HS4105:'${level}'}}`,
      'plugins/test.ts':
        "export default {id:'test',setup(api){api.view({stage:()=>[{key:'hero',src:'missing',x:0,y:0}]})}}",
      'scripts/main.hoshi': '# start\nFirst.\n@end\n',
    })
    const result = await hoshi(root, ['layout', '--json', '--no-ui'])
    expect(result.code).toBe(level === 'off' ? 0 : 1)
    expect(json(result).diagnostics).toMatchObject(
      level === 'off' ? [] : [{ code: 'HS4105', severity: 'error', line: 2 }],
    )
    expect(json(await hoshi(root, ['check', '--json'])).ok).toBe(true)
  },
)

it('reports the camera frame and where nodes are drawn under it', async () => {
  const root = await project({
    'plugins/test.ts':
      "export default {id:'test',setup(api){api.view({stage:()=>[{key:'hero',src:'absent',x:960,y:1080}],screen:()=>({camera:{zoom:2,focus:'hero'}})})}}",
    'scripts/main.hoshi': '# start\nFirst.\n@end\n',
  })
  const layout = await hoshi(root, ['layout', '--json', '--no-ui', '--at', 'start:2'])
  expect(layout.code, layout.stderr || layout.stdout).toBe(0)
  expect(json(layout)).toMatchObject({
    camera: { zoom: 2, x: 960, y: 375, focus: 'test/hero' },
    nodes: [
      {
        key: 'test/hero',
        box: { x: 680, y: 140, w: 560, h: 940 },
        shown: { x: 400, y: 70, w: 1120, h: 1880 },
      },
    ],
  })
  const human = await hoshi(root, ['layout', '--no-ui', '--at', 'start:2'])
  expect(human.stdout).toContain('camera  zoom 2 at 960,375 on test/hero')
})
