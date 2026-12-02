import { expect, it } from 'vitest'
import { defineCommand, defineGame, definePlugin, plainText, sliceOf, type TextRun } from './index'
import { runHeadless } from './testing'

it('preserves object identity and inferred fields through definition helpers', () => {
  const command = { body: 'none' as const }
  const plugin = { id: 'x', setup() {} }
  const game = { title: '游戏', lint: { HS4101: 'off' as const } }
  expect(defineCommand(command)).toBe(command)
  expect(definePlugin(plugin)).toBe(plugin)
  expect(defineGame(game)).toBe(game)
})

it('extracts text, line breaks and ruby base text while skipping other segments', () => {
  const runs: TextRun[] = [
    { text: 'A😀' },
    { tag: 'br' },
    { tag: 'ruby', arg: 'reading' },
    { text: '字' },
    { close: 'ruby' },
    { tag: 'w', arg: 500 },
    { tag: 'w' },
    { tag: 'speed', arg: 2 },
    { tag: 'b' },
    { text: 'B' },
    { close: 'b' },
    { motion: 'nod', args: [1] },
    { command: { op: 'p.inline', args: { text: 'ignored' }, wait: true } },
  ]
  expect(plainText(runs)).toBe('A😀\n字B')
  expect(plainText([])).toBe('')
  expect(plainText(undefined)).toBe('')
})

it('extracts interpolated text after runtime evaluation', () => {
  let text = ''
  const game = runHeadless({
    script:
      '@state\n  count=2\n# start\n@p.text "Count: {$count}{br}{ruby=reading}字{/ruby}"\n@end',
    plugins: [
      definePlugin({
        id: 'p',
        setup(api) {
          api.command('text', {
            args: { text: { type: 'text', positional: 0, required: true } },
            run(ctx) {
              text = plainText(ctx.args.text)
            },
          })
        },
      }),
    ],
  })
  expect(game.status).toBe('ended')
  expect(text).toBe('Count: 2\n字')
})

it.each([false, true])(
  'preserves read-only snapshots and ownership checks through the typed slice wrapper with cross-plugin access=%s',
  (foreign) => {
    const state = sliceOf<{ values: number[] }>('owner')
    const game = runHeadless({
      script: `# start\n@${foreign ? 'other' : 'owner'}.change\n@end`,
      plugins: [
        definePlugin({
          id: 'owner',
          setup(api) {
            api.slice('owner', { initial: { values: [1] } })
            api.command('change', {
              run(ctx) {
                const before = state.read(ctx)
                expect(before).toBe(ctx.slice('owner'))
                expect(Object.isFrozen(before.values)).toBe(true)
                state.update(ctx, (draft) => {
                  draft.values.push(2)
                })
                expect(before.values).toEqual([1])
                expect(state.read(ctx).values).toEqual([1, 2])
              },
            })
          },
        }),
        definePlugin({
          id: 'other',
          setup(api) {
            api.command('change', {
              run(ctx) {
                expect(state.read(ctx).values).toEqual([1])
                state.update(ctx, (draft) => {
                  draft.values.push(3)
                })
              },
            })
          },
        }),
      ],
    })
    expect(game.state.slices.owner).toEqual({ values: foreign ? [1] : [1, 2] })
    expect(game.status).toBe(foreign ? 'halted' : 'ended')
    expect(game.vm.diagnostic?.code).toBe(foreign ? 'HS6041' : undefined)
  },
)

it('types slot components with their declared props for plugin authors', () => {
  const component = (_props: { title: string }) => null
  const definition = definePlugin({
    id: 'custom',
    setup(api) {
      api.ui.slot('system.title', component)
      // @ts-expect-error Slot components must accept the declared props.
      api.ui.slot<{ count: number }>('system.menu', component)
    },
  })
  expect(definition.id).toBe('custom')
})
