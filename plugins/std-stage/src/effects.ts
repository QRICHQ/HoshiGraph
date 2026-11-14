import { type CommandDefinition, defineCommand } from '@hoshigraph/plugin-sdk'
import { characterRef, stage } from './state'

export const camera: CommandDefinition = defineCommand({
  ai: { description: 'Set camera zoom and optional character target, or reset; waits by default.' },
  waits: true,
  args: {
    action: { type: 'enum', values: ['zoom', 'reset'], positional: 0, required: true },
    zoom: { type: 'number', positional: 1, default: 1 },
    target: { type: 'character', preposition: 'on' },
    duration: { type: 'duration', positional: 2, default: 0 },
  },
  run(ctx) {
    const next =
      ctx.args.action === 'reset'
        ? { zoom: 1, target: null }
        : {
            zoom: Number(ctx.args.zoom),
            target: ctx.args.target === undefined ? null : characterRef(ctx.args.target).name,
          }
    stage.update(ctx, (draft) => {
      draft.camera = next
    })
    ctx.effect({ op: 'stage.camera', ...next }, { duration: Number(ctx.args.duration) })
    return ctx.done()
  },
})
export const shake: CommandDefinition = defineCommand({
  inline: true,
  ai: { description: 'Emit a zero-duration shake effect for a target.' },
  waits: false,
  args: {
    target: { type: 'string', positional: 0, required: true },
    strong: { type: 'bool', flag: true },
  },
  run(ctx) {
    ctx.effect(
      { op: 'stage.shake', target: String(ctx.args.target), strong: ctx.args.strong === true },
      { duration: 0 },
    )
    return ctx.done()
  },
})
export const flash: CommandDefinition = defineCommand({
  inline: true,
  ai: { description: 'Emit a color flash for the specified duration; does not wait by default.' },
  waits: false,
  args: {
    color: { type: 'any', positional: 0, required: true },
    duration: { type: 'duration', positional: 1, required: true },
  },
  run(ctx) {
    ctx.effect(
      { op: 'stage.flash', color: ctx.args.color as string },
      { duration: Number(ctx.args.duration) },
    )
    return ctx.done()
  },
})
export const tint: CommandDefinition = defineCommand({
  ai: { description: 'Set a persistent tint, or clear it; does not wait by default.' },
  waits: false,
  args: {
    tint: { type: 'string', positional: 0, required: true },
    duration: { type: 'duration', positional: 1, default: 0 },
  },
  run(ctx) {
    const tint = ctx.args.tint === 'clear' ? null : String(ctx.args.tint)
    stage.update(ctx, (draft) => {
      draft.tint = tint
    })
    ctx.effect({ op: 'stage.tint', tint }, { duration: Number(ctx.args.duration) })
    return ctx.done()
  },
})
export const weather: CommandDefinition = defineCommand({
  ai: { description: 'Set rain or snow, or clear weather; does not wait by default.' },
  waits: false,
  args: {
    weather: { type: 'enum', values: ['rain', 'snow', 'clear'], positional: 0, required: true },
    fade_in: { type: 'duration' },
  },
  run(ctx) {
    const weather = ctx.args.weather === 'clear' ? null : String(ctx.args.weather)
    stage.update(ctx, (draft) => {
      draft.weather = weather
    })
    ctx.effect({ op: 'stage.weather', weather }, { duration: Number(ctx.args.fade_in ?? 0) })
    return ctx.done()
  },
})
