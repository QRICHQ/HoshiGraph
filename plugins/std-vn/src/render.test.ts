import type { ChoiceProps, TextboxProps, TextRun } from '@hoshigraph/plugin-sdk'
import { runHeadless } from '@hoshigraph/plugin-sdk/testing'
import { expect, it } from 'vitest'
import stage from '../../std-stage/src/index'
import vn from './index'
import { schedule } from './text'

const plugins = [
  { definition: stage, provides: ['stage'] },
  { definition: vn, optionalDependsOn: ['stage'] },
]
const characters = { hina: { name: '日菜', groups: { face: ['normal'] } } }
const definitions = { hina: { name: '日菜', color: '#f29bb8' } }
const advance = { kind: 'action', name: 'advance' }

it('schedules text, pauses, speed, ruby, styles and inline runs', () => {
  const runs: TextRun[] = [
    { text: 'ab' },
    { tag: 'w', arg: 100 },
    { tag: 'speed', arg: 2 },
    { tag: 'ruby', arg: 'ひな' },
    { text: '日菜' },
    { close: 'ruby' },
    { motion: 'nod' },
    { tag: 'b' },
    { text: 'c' },
    { close: 'b' },
    { tag: 'w' },
    { command: { op: 'stage.flash', args: { color: 'red' } } },
    { text: 'd' },
  ]
  expect(schedule(runs, 10)).toEqual([
    {
      runs: [
        { text: 'ab', at: 0, until: 20 },
        { text: '', at: 20, until: 120 },
        { text: '日菜', at: 120, until: 130, style: { ruby: 'ひな' } },
        { motion: 'nod', args: [], at: 130 },
        { text: 'c', at: 130, until: 135, style: { bold: true } },
      ],
      duration: 135,
    },
    {
      runs: [
        { command: { op: 'stage.flash', args: { color: 'red' } }, at: 0 },
        { text: 'd', at: 0, until: 5 },
      ],
      duration: 5,
    },
  ])
  // Instant text: pauses vanish but segments remain (D144).
  expect(schedule(runs, 0).map((s) => s.duration)).toEqual([0, 0])
})

it('textbox props follow the parked segment; earlier segments are past', () => {
  const game = runHeadless(
    {
      script: '# start\nhina: 一{w}二\n"？？？": 三\n旁白\n@end',
      plugins,
      characters,
      definitions,
      settings: { textSpeed: 10 },
    },
    { render: true },
  )
  const textbox = () => game.frame().ui[0]?.props as TextboxProps
  expect(game.frame().ui.map((slot) => slot.slot)).toEqual(['dialog.textbox'])
  expect(textbox()).toMatchObject({
    speaker: '日菜',
    character: 'hina',
    color: '#f29bb8',
    runs: [{ text: '一', at: 0, until: 10 }],
    complete: false,
  })
  game.input(advance) // completes the segment early
  expect(textbox().complete).toBe(true)
  game.input(advance)
  expect(textbox().runs).toEqual([
    { text: '一', at: -1, until: -1 },
    { text: '二', at: 0, until: 10 },
  ])
  game.input(advance)
  game.input(advance)
  expect(textbox()).toMatchObject({ speaker: '？？？', character: null, color: null })
  game.input(advance)
  game.input(advance)
  expect(textbox()).toMatchObject({ speaker: null, character: null })
})

it('choice props list visible options and select dispatches the item', () => {
  const game = runHeadless(
    {
      script:
        '@state\n    ok = false\n\n# start\n@choice timeout=2s\n    - 甲\n        A\n    - 乙 [if ok]\n        B\n    @on timeout\n        T\n@end',
      plugins,
    },
    { render: true },
  )
  const props = game.frame().ui[0]?.props as ChoiceProps
  expect(props.options.map((o) => o.runs)).toEqual([[{ text: '甲', at: 0, until: 0 }]])
  expect(props.timeout).toEqual({ since: 0, deadline: 2000 })
  props.options[0]?.select()
  game.vm.advance(0) // queued inputs apply on the next advance; the runtime advances every frame
  // The choice stays mounted while the item body runs, but hides itself.
  expect(game.frame().ui.map((slot) => [slot.slot, slot.props === null])).toEqual([
    ['dialog.choice', true],
    ['dialog.textbox', false],
  ])
})
