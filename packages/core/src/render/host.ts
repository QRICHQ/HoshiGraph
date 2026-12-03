import type { JsonValue } from '@hoshigraph/script'
import { RuntimeError } from '../diagnostics'
import { runAs } from '../plugin/acting'
import type { CommandContext, Outcome, PluginRuntime, ReadContext } from '../plugin/types'
import { duration, invokeCallback, json, own } from '../vm/commands'
import {
  copy,
  deepFreeze,
  type EffectRecord,
  type JsonObject,
  type VmLogEntry,
  type VmOptions,
} from '../vm/state'
import type { Vm } from '../vm/vm'
import type {
  AudioIntent,
  AudioScene,
  CharacterDefinition,
  EffectSurface,
  MountedSlot,
  MountView,
  RenderFrame,
  StageIntent,
  StageNode,
  StageScreen,
  ViewContext,
} from './types'

export interface RenderHostOptions {
  runtime: PluginRuntime
  characters: Record<string, CharacterDefinition>
  dev?: boolean
  log?(entry: VmLogEntry): void
}
export interface RenderHost {
  hooks: Required<Pick<NonNullable<VmOptions['host']>, 'effect' | 'surfaces' | 'release'>>
  frame(vm: Vm, mode: 'live' | 'restore'): RenderFrame
  /** Uses the VM supplied to the latest frame; no VM operation is recorded. */
  inline(command: { op: string; args: JsonObject }, now: number): void
}
const qualified = (owner: string, key: string): string =>
  key.includes('/') ? key : `${owner}/${key}`
const ownerOf = (op: string): string => op.slice(0, op.indexOf('.'))
type PendingIntent =
  | { effect: EffectRecord; owner?: string }
  | { stage: StageIntent }
  | { audio: AudioIntent }

export function createRenderHost(options: RenderHostOptions): RenderHost {
  const { runtime } = options
  const definitions = deepFreeze({ characters: copy(options.characters) })
  const mounts = new Map<
    string,
    { owner: string; projectors: { slot: string; fn: (view: MountView) => unknown }[] }
  >()
  let pendingIntents: PendingIntent[] = [],
    stageIntents: StageIntent[] = [],
    audioIntents: AudioIntent[] = []
  let current: Vm | undefined,
    previousRevision: number | undefined,
    revision = 0
  let nodes: StageNode[] = [],
    screen: StageScreen = {},
    channels: AudioScene = {},
    ui: MountedSlot[] = []
  const log = (message: string, tick = 0, id?: string): void => {
    try {
      options.log?.({
        kind: 'plugin-diagnostic',
        message,
        tick,
        ...(id === undefined ? {} : { id }),
      })
    } catch {
      /* Render diagnostics must not affect execution. */
    }
  }
  const attempt = <T>(id: string, now: number, fn: () => T): T | undefined => {
    try {
      return invokeCallback(`render ${id}`, fn)
    } catch (error) {
      log(error instanceof Error ? error.message : String(error), now, id)
    }
  }
  function effect(record: EffectRecord, owner?: string): void {
    const spec = record.spec
    if (owner === undefined) {
      if (!spec || typeof spec !== 'object' || Array.isArray(spec) || typeof spec.op !== 'string')
        return
      owner = ownerOf(spec.op)
    }
    const plugin = owner,
      handler = own(runtime.views, plugin)?.effect
    if (!handler) return
    // A failed contribution cannot leave half of its intents in the next frame.
    const stage: StageIntent[] = [],
      audio: AudioIntent[] = [],
      at = record.at
    const fx: EffectSurface = {
      at,
      duration: record.duration,
      stage: {
        transition: (key, transition) => {
          stage.push({
            kind: 'transition',
            key: qualified(plugin, key),
            transition: copy(transition),
            at,
          })
        },
        move: (key, duration) => {
          stage.push({ kind: 'move', key: qualified(plugin, key), duration, at })
        },
        motion: (key, name, args = []) => {
          stage.push({ kind: 'motion', key: qualified(plugin, key), name, args: copy(args), at })
        },
        screen: (name, args = {}) => {
          stage.push({ kind: 'screen', name, args: copy(args), duration: record.duration, at })
        },
      },
      audio: {
        play: (channel, asset) => {
          audio.push({ kind: 'play', channel, asset, at })
        },
        stop: (channel, fade = 0) => {
          audio.push({ kind: 'stop', channel, fade, at })
        },
        fade: (channel, fadeIn, fadeOut) => {
          audio.push({ kind: 'fade', channel, fadeIn, fadeOut, at })
        },
      },
    }
    const ok = attempt(`${owner}.effect`, at, () => {
      const result = handler(deepFreeze(copy(spec)), deepFreeze(fx))
      invokeCallback('effect', () => result)
      return true
    })
    if (ok) {
      stageIntents.push(...stage)
      audioIntents.push(...audio)
    }
  }
  return {
    hooks: {
      effect: (record) => {
        pendingIntents.push({ effect: copy(record) })
      },
      surfaces(site, now) {
        const owner = ownerOf(site.node.op),
          entry = { owner, projectors: [] as { slot: string; fn: (view: MountView) => unknown }[] }
        mounts.set(site.instance, entry)
        const active = (): boolean => mounts.get(site.instance) === entry
        return Object.freeze({
          ui: Object.freeze({
            mount(slot: string, fn: (view: MountView) => unknown) {
              if (active()) entry.projectors.push({ slot, fn })
            },
          }),
          stage: Object.freeze({
            motion(key: string, name: string, args: readonly JsonValue[] = []) {
              if (active())
                pendingIntents.push({
                  stage: {
                    kind: 'motion',
                    key: qualified(owner, key),
                    name,
                    args: copy(args),
                    at: now(),
                  },
                })
            },
          }),
          audio: Object.freeze({
            play(channel: 'sfx' | 'voice', asset: string) {
              if (active())
                pendingIntents.push({ audio: { kind: 'play', channel, asset, at: now() } })
            },
            stop(channel: string) {
              if (active())
                pendingIntents.push({ audio: { kind: 'stop', channel, fade: 0, at: now() } })
            },
          }),
        })
      },
      release(instance) {
        mounts.delete(instance)
      },
    },
    frame(vm, mode) {
      const vmRevision = vm.revision,
        now = vm.read((ctx) => ctx.now)
      const changed = current !== vm || previousRevision !== vmRevision
      current = vm
      if (mode === 'restore') {
        pendingIntents = []
        stageIntents = []
        audioIntents = []
      } else {
        const pending = pendingIntents
        pendingIntents = []
        for (const intent of pending) {
          if ('effect' in intent) vm.read(() => effect(intent.effect, intent.owner))
          else if ('stage' in intent) stageIntents.push(intent.stage)
          else audioIntents.push(intent.audio)
        }
      }
      if (changed) {
        previousRevision = vmRevision
        revision++
        nodes = []
        screen = {}
        channels = {}
        ui = []
        const viewSlots = new Set<string>()
        for (const [owner, view] of Object.entries(runtime.views)) {
          if (view.stage) {
            const projected = attempt(`${owner}.stage`, now, () =>
              vm.read((ctx) => {
                const result = invokeCallback('stage', () =>
                  view.stage?.(Object.assign(ctx, { definitions }) as ViewContext),
                )
                return result?.map((node) => ({ ...copy(node), key: qualified(owner, node.key) }))
              }),
            )
            if (projected) nodes.push(...projected)
          }
          if (view.screen) {
            const projected = attempt(`${owner}.screen`, now, () =>
              vm.read((ctx) =>
                copy(
                  invokeCallback('screen', () =>
                    view.screen?.(Object.assign(ctx, { definitions }) as ViewContext),
                  ) ?? {},
                ),
              ),
            )
            for (const field of ['camera', 'tint', 'weather'] as const) {
              const value = projected?.[field]
              if (value === undefined) continue
              if (Object.hasOwn(screen, field)) {
                if (options.dev)
                  log(`Stage ${field} is already projected; ignoring ${owner}`, now, owner)
                continue
              }
              if (field === 'camera') {
                const camera = value as NonNullable<StageScreen['camera']>
                screen.camera = {
                  zoom: camera.zoom,
                  focus: camera.focus ? qualified(owner, camera.focus) : null,
                }
              } else Object.assign(screen, { [field]: value })
            }
          }
          if (view.audio) {
            const projected = attempt(`${owner}.audio`, now, () =>
              vm.read((ctx) =>
                Object.entries(
                  invokeCallback('audio', () =>
                    view.audio?.(Object.assign(ctx, { definitions }) as ViewContext),
                  ) ?? {},
                ),
              ),
            )
            for (const [channel, state] of projected ?? []) {
              if (Object.hasOwn(channels, channel)) {
                if (options.dev)
                  log(
                    `Audio channel ${channel} is already projected; ignoring ${owner}`,
                    now,
                    owner,
                  )
              } else
                Object.defineProperty(channels, channel, { value: copy(state), enumerable: true })
            }
          }
          if (view.ui) {
            const projected = attempt(`${owner}.ui`, now, () =>
              vm.read((ctx) =>
                Object.entries(
                  copy(
                    invokeCallback('ui', () =>
                      view.ui?.(Object.assign(ctx, { definitions }) as ViewContext),
                    ) ?? {},
                  ),
                ),
              ),
            )
            for (const [slot, props] of projected ?? []) {
              if (props === null) continue
              if (viewSlots.has(slot)) {
                if (options.dev)
                  log(`UI slot ${slot} is already projected; ignoring ${owner}`, now, owner)
                continue
              }
              viewSlots.add(slot)
              ui.push({ instance: `view:${owner}`, slot, props })
            }
          }
        }
        for (const [instance, entry] of mounts)
          for (const projector of entry.projectors) {
            const slot = attempt(`${entry.owner}.projector`, now, () =>
              vm.view(instance, (ctx) => ({
                instance,
                slot: projector.slot,
                props: runAs(entry.owner, () =>
                  invokeCallback('projector', () =>
                    projector.fn(Object.assign(ctx, { definitions })),
                  ),
                ),
              })),
            )
            if (slot) ui.push(slot)
          }
      }
      const frame: RenderFrame = {
        now,
        mode,
        revision,
        stage: { nodes, screen, intents: stageIntents },
        audio: { channels, intents: audioIntents },
        ui,
      }
      stageIntents = []
      audioIntents = []
      return frame
    },
    inline(command, now) {
      const def = own(runtime.commands, command.op)
      const deny = (operation: string): never => {
        throw new RuntimeError('HS6050', { operation })
      }
      if (def?.inline !== true) deny(`command ${command.op} without inline: true`)
      if (!current) deny('inline execution before the first frame')
      duration(now)
      json(command.args, 'Inline arguments')
      const args = Object.fromEntries(
        Object.entries(def?.args ?? {})
          .filter(([, schema]) => schema.default !== undefined)
          .map(([name, schema]) => [name, copy(schema.default)]),
      )
      const pending: EffectRecord[] = [],
        messages: string[] = [],
        outcomes = new WeakSet<object>()
      const id = `inline:${command.op}`
      current?.read((read: ReadContext) => {
        const allowed = {
          args: deepFreeze({ ...args, ...copy(command.args) }),
          node: Object.freeze({ id, op: command.op }),
          characters: read.characters,
          settings: read.settings,
          vars: read.vars,
          slice: read.slice,
          now,
          effect(spec: JsonValue, options: { duration: number }) {
            json(spec, 'Inline effect')
            duration(options.duration)
            pending.push({
              spec: copy(spec),
              at: now,
              duration: options.duration,
              instance: id,
              fiber: '',
            })
          },
          diagnostic(message: string) {
            if (typeof message !== 'string') deny('non-string diagnostic')
            messages.push(message)
          },
          done(value: JsonValue = null): Outcome {
            json(value, 'Inline done value')
            const outcome = { kind: 'done', value: copy(value) }
            outcomes.add(outcome)
            return outcome as Outcome
          },
        }
        let active = true
        const ctx = new Proxy(allowed, {
          get(target, key) {
            if (!active) return deny('expired context')
            if (!Object.hasOwn(target, key)) return deny(String(key))
            const value = Reflect.get(target, key)
            return typeof value === 'function'
              ? (...args: unknown[]) => {
                  if (!active) return deny('expired context')
                  return Reflect.apply(value, target, args)
                }
              : value
          },
          set: () => deny('context assignment'),
        }) as unknown as CommandContext
        try {
          const result = invokeCallback('inline', () => def?.run?.(ctx))
          if (
            result !== undefined &&
            (result === null || typeof result !== 'object' || !outcomes.has(result))
          )
            deny('foreign outcome')
        } finally {
          active = false
        }
      })
      for (const record of pending)
        pendingIntents.push({ effect: record, owner: ownerOf(command.op) })
      for (const message of messages) log(message, now, id)
    },
  }
}
