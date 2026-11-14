import { runHeadless } from '@hoshigraph/plugin-sdk/testing'
import { expect, it } from 'vitest'
import { createPluginHost } from '../../../packages/core/src/plugin/host'
import audio from './index'

it('registers four render-only volume settings without applying defaults to the VM', () => {
  const host = createPluginHost()
  expect(host.register(audio, { version: '1' }).ok).toBe(true)
  const runtime = host.runtime()
  for (const [name, label] of [
    ['musicVolume', '音乐音量'],
    ['sfxVolume', '音效音量'],
    ['voiceVolume', '语音音量'],
    ['ambientVolume', '环境音量'],
  ])
    expect(runtime.settings[name as string]).toEqual({
      type: 'number',
      default: 1,
      min: 0,
      max: 1,
      step: 0.05,
      label,
      group: 'audio',
      owner: 'audio',
    })
  expect(runtime.commands['audio.sfx']?.inline).toBe(true)
  expect(runtime.commands['audio.voice']?.inline).toBe(true)
  const game = runHeadless({ script: '# start\n@sfx ping\n@end', plugins: [audio] })
  expect(game.vm.settings).toEqual({})
  expect(game.recording().initial.settings).toEqual({})
})
