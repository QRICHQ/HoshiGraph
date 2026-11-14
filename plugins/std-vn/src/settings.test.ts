import { runHeadless } from '@hoshigraph/plugin-sdk/testing'
import { expect, it } from 'vitest'
import { createPluginHost } from '../../../packages/core/src/plugin/host'
import vn from './index'

it('registers textSpeed as a logic setting while preserving instant headless text', () => {
  const host = createPluginHost()
  expect(host.register(vn, { version: '1' }).ok).toBe(true)
  expect(host.runtime().settings.textSpeed).toEqual({
    type: 'number',
    default: 30,
    min: 0,
    max: 100,
    step: 1,
    label: '逐字间隔（毫秒）',
    group: '文字',
    logic: true,
    owner: 'vn',
  })
  const game = runHeadless({ script: '# start\nHello\n@end', plugins: [vn] })
  expect(game.vm.settings).toEqual({})
  game.input({ kind: 'action', name: 'advance' })
  expect(game.status).toBe('ended')
  expect(game.recording().initial.settings).toEqual({})
})
