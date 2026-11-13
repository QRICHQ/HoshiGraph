import { expect, it } from 'vitest'
import { roundTrip } from '../index'
import { end, node, options, program } from '../vm/test-support'

it('每个询问点保存 JSON 往返后结果相同，load 没有额外 run，at 只选指定点', () => {
  let mounts = 0,
    runs = 0
  const opts = options(
    program([node('one', 'p.say'), node('two', 'p.say'), node('three', 'p.say'), end]),
    {
      'p.say': {
        foreground: true,
        run(ctx) {
          runs++
          return ctx.park(null)
        },
        wake: (ctx) => ctx.done(),
        mount() {
          mounts++
        },
        prompt: () => ({ kind: 'say', default: { kind: 'next' } }),
      },
    },
  )
  expect(roundTrip(opts, [])).toEqual({ ok: true, points: 3, failures: [] })
  // Baseline plus three full executions: each original run is counted exactly once.
  expect(runs).toBe(12)
  expect(mounts).toBe(15)
  runs = 0
  mounts = 0
  expect(roundTrip(opts, [], { at: [1] })).toEqual({ ok: true, points: 1, failures: [] })
  expect(runs).toBe(6)
  expect(mounts).toBe(7)
  expect(roundTrip(opts, [], { at: [] })).toEqual({ ok: true, points: 0, failures: [] })
})
it('把进度藏在闭包而不是状态的插件报告 differs', () => {
  let hidden = 0
  const opts = options(
    program([node('one', 'p.say'), node('two', 'p.say'), end], { progress: 0 }),
    {
      'p.say': {
        foreground: true,
        run: (ctx) => ctx.park(null),
        wake(ctx) {
          ctx.update('vars', (vars) => {
            vars.progress = ++hidden
          })
          return ctx.done()
        },
        prompt: () => ({ kind: 'say', default: { kind: 'next' } }),
      },
    },
  )
  const report = roundTrip(opts, [])
  expect(report.ok).toBe(false)
  expect(report.failures).toMatchObject([
    { at: 0, reason: 'differs' },
    { at: 1, reason: 'differs' },
  ])
})
it('持久状态、已读记录、设置随 saving VM 带入 load', () => {
  const opts = options(
    program([node('one', 'p.say'), node('two', 'p.say'), end]),
    {
      'p.say': {
        foreground: true,
        run: (ctx) => ctx.park(null),
        wake(ctx) {
          ctx.update('vars', (vars) => {
            vars.observed = [
              ctx.isRead('one'),
              Number(ctx.settings.speed),
              Number(ctx.persistent.saved),
            ]
          })
          return ctx.done()
        },
        prompt: () => ({ kind: 'say', default: { kind: 'next' } }),
      },
    },
    { settings: { speed: 3 }, persistent: { vars: { saved: 9 } } },
  )
  expect(roundTrip(opts, []).ok).toBe(true)
})
