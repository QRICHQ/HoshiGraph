import type { RenderFrame, Vm } from '@hoshigraph/core'
import { expect, it, vi } from 'vitest'
import { settingGroups } from './settings'
import { staticTitleFrame, withMusic } from './title'
import { observeUnlocks } from './unlocks'

it('groups settings in registration order, skips unboundable numbers, labels enum values', () => {
  const set = vi.fn()
  const groups = settingGroups(
    {
      textSpeed: {
        type: 'number',
        default: 30,
        min: 0,
        max: 100,
        label: '逐字间隔',
        group: '文字',
      },
      volume: {
        type: 'number',
        default: 1,
        min: 0,
        max: 1,
        step: 0.05,
        label: '音量',
        group: '声音',
      },
      free: { type: 'number', default: 1, label: '无界' },
      skip: { type: 'bool', default: false, label: '快进', group: '文字' },
      lang: {
        type: 'enum',
        default: 'zh',
        values: ['zh', 'ja'],
        valueLabels: { zh: '中文' },
        label: '语言',
      },
    },
    { textSpeed: 12, skip: true },
    set,
  )
  expect(groups.map((g) => [g.name, g.items.map((i) => i.name)])).toEqual([
    ['文字', ['textSpeed', 'skip']],
    ['声音', ['volume']],
    [null, ['lang']],
  ])
  const [speed] = groups[0]?.items ?? []
  expect(speed).toMatchObject({ type: 'number', value: 12, step: 1 })
  expect(groups[2]?.items[0]).toMatchObject({
    value: 'zh',
    options: [
      { value: 'zh', label: '中文' },
      { value: 'ja', label: 'ja' },
    ],
  })
  speed?.set(40)
  expect(set).toHaveBeenCalledWith('textSpeed', 40)
})

it('unlocks declared CG, music and endings seen in main-game frames', () => {
  const frame = {
    ...staticTitleFrame({ background: 'cg/rain', music: 'bgm/theme' }, 'live'),
    stage: {
      nodes: [
        { key: 'a', src: 'cg/rain', x: 0, y: 0 },
        { key: 'b', src: ['hina/base', 'cg/smile'], x: 0, y: 0 },
      ],
      screen: {},
      intents: [],
    },
  } satisfies RenderFrame
  const unlock = vi.fn()
  const vm = { status: 'ended', state: { ended: { ending: 'good' } } } as unknown as Vm
  observeUnlocks(
    frame,
    vm,
    {
      cg: new Set(['cg/rain', 'cg/smile']),
      endings: new Set(['good']),
      music: new Set(['bgm/theme']),
    },
    unlock,
  )
  expect(unlock.mock.calls).toEqual([
    ['cg', 'cg/rain'],
    ['cg', 'cg/smile'],
    ['music', 'bgm/theme'],
    ['endings', 'good'],
  ])
})

it('builds the configured title backdrop and lets the music room take over the music channel', () => {
  const frame = staticTitleFrame({ background: 'bg/title', music: 'bgm/title' }, 'restore')
  expect(frame.stage.nodes[0]).toMatchObject({ src: 'bg/title', fit: 'cover' })
  expect(withMusic(frame, 'bgm/ending').audio.channels.music?.asset).toBe('bgm/ending')
  expect(withMusic(frame, null)).toBe(frame)
})
