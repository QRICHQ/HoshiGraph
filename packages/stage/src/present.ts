/**
 * Pure stage reconciler: turns render frames into a picture sampled at a logical tick.
 * Knows nothing about Pixi, so it is fully testable in Node.
 */
import type {
  JsonValue,
  Motion,
  StageIntent,
  StageNode,
  StageScreen,
  TransitionRef,
} from '@hoshigraph/core'

export interface PresentedSprite {
  /** Stable display id: the node key, or `<key>#from` for the outgoing half of a cross-fade. */
  id: string
  key: string
  node: StageNode
  x: number
  y: number
  scale: number
  /** Degrees. */
  rotate: number
  alpha: number
}
export interface CameraTarget {
  zoom: number
  /** Qualified node key to frame, or null for the visible center. */
  focus: string | null
}
export type Weather = 'rain' | 'snow'
export interface Picture {
  /** Draw order: `stage` layer then `fg`, each by `z` then projection order. */
  sprites: PresentedSprite[]
  /** Whole-stage transition: alpha of the frozen previous picture and of the live one. */
  scene: { snapshot: number; live: number } | null
  shake: { x: number; y: number }
  flash: { color: string; alpha: number } | null
  /** Camera target, and the one it moves from while the eased progress `t` is below 1. */
  camera: { to: CameraTarget; from: CameraTarget | null; t: number }
  /** Tint target, and the one it fades from while `t` is below 1. */
  tint: { to: string | null; from: string | null; t: number }
  /** Weather layers and their opacity; two while one weather fades into another. */
  weather: { kind: Weather; alpha: number }[]
  /** Nothing is animating; the picture will not change until the next frame with new input. */
  idle: boolean
}
export interface ApplyResult {
  /** The renderer must freeze the current picture before drawing the new one. */
  snapshot: boolean
}
export interface ReconcilerOptions {
  motions?: Readonly<Record<string, Motion>>
  warn?(message: string): void
}

interface Ramp {
  transition: TransitionRef
  at: number
}
interface Entry {
  key: string
  node: StageNode
  order: number
  enter?: Ramp
  exit?: Ramp
  from?: Ramp & { node: StageNode }
  move?: { x: number; y: number; at: number; duration: number }
  motions: { motion: Motion; params: Record<string, JsonValue>; at: number; seed: number }[]
}

interface ScreenTargets {
  camera: CameraTarget
  tint: string | null
  weather: Weather | null
}
type ScreenField = keyof ScreenTargets
interface ScreenRamp<T> {
  from: T
  at: number
  duration: number
}
const SCREEN_FIELDS: readonly ScreenField[] = ['camera', 'tint', 'weather']

const KNOWN_TRANSITIONS = new Set(['fade', 'dissolve'])
const DEFAULT_SHAKE = 500
const DEFAULT_FLASH = 300

export class Reconciler {
  private entries = new Map<string, Entry>()
  private scene: Ramp | null = null
  private screen: {
    name: string
    args: Record<string, JsonValue>
    at: number
    duration: number
  }[] = []
  private targets: ScreenTargets = { camera: { zoom: 1, focus: null }, tint: null, weather: null }
  private ramps: { [F in ScreenField]?: ScreenRamp<ScreenTargets[F]> } = {}
  private warned = new Set<string>()
  constructor(private options: ReconcilerOptions = {}) {}

  /** Replaces the motion registry (hot reload); motions already playing keep their samplers. */
  setMotions(motions: Readonly<Record<string, Motion>>): void {
    this.options = { ...this.options, motions }
  }

  apply(
    frame: {
      mode: 'live' | 'restore'
      nodes: readonly StageNode[]
      screen?: StageScreen
      intents: readonly StageIntent[]
    },
    now: number,
  ): ApplyResult {
    const targets = screenTargets(frame.screen ?? {})
    if (frame.mode === 'restore') {
      this.targets = targets
      this.ramps = {}
      this.entries.clear()
      frame.nodes.forEach((node, order) => {
        this.entries.set(node.key, { key: node.key, node, order, motions: [] })
      })
      this.scene = null
      this.screen = []
      return { snapshot: false }
    }
    const transitions = new Map<string, Ramp>()
    const moves = new Map<string, { duration: number; at: number }>()
    let snapshot = false
    for (const intent of frame.intents) {
      if (intent.kind === 'transition') {
        const ramp = { transition: this.checked(intent.transition), at: intent.at }
        if (ramp.transition.duration <= 0) continue
        if (intent.key === '*' || intent.key.endsWith('/*')) {
          this.scene = ramp
          snapshot = true
        } else transitions.set(intent.key, ramp)
      } else if (intent.kind === 'move') moves.set(intent.key, intent)
    }
    this.retarget(targets, frame.intents)
    if (snapshot) for (const entry of this.entries.values()) delete entry.exit
    this.sync(frame.nodes, snapshot ? new Map() : transitions, moves, now)
    for (const intent of frame.intents) {
      if (intent.kind === 'motion') this.addMotion(intent)
      else if (intent.kind === 'screen' && !SCREEN_FIELDS.includes(intent.name as ScreenField))
        this.screen.push({
          name: intent.name,
          args: intent.args as Record<string, JsonValue>,
          at: intent.at,
          duration: intent.duration,
        })
    }
    return { snapshot }
  }

  /** Starts a ramp for each screen field that changed, timed by its intent in this frame. */
  private retarget(targets: ScreenTargets, intents: readonly StageIntent[]): void {
    for (const field of SCREEN_FIELDS) {
      if (JSON.stringify(this.targets[field]) === JSON.stringify(targets[field])) continue
      const intent = intents.findLast(
        (candidate) => candidate.kind === 'screen' && candidate.name === field,
      )
      if (intent && intent.kind === 'screen' && intent.duration > 0)
        Object.assign(this.ramps, {
          [field]: { from: this.targets[field], at: intent.at, duration: intent.duration },
        })
      else delete this.ramps[field]
    }
    this.targets = targets
  }

  private sync(
    nodes: readonly StageNode[],
    transitions: Map<string, Ramp>,
    moves: Map<string, { duration: number; at: number }>,
    now: number,
  ): void {
    const seen = new Set<string>()
    nodes.forEach((node, order) => {
      seen.add(node.key)
      const ramp = transitions.get(node.key)
      const entry = this.entries.get(node.key)
      if (!entry || entry.exit) {
        this.entries.set(node.key, {
          key: node.key,
          node,
          order,
          motions: entry?.motions ?? [],
          ...(ramp ? { enter: ramp } : {}),
        })
        return
      }
      const previous = entry.node
      entry.order = order
      entry.node = node
      if (!sameSource(previous, node)) {
        if (ramp) entry.from = { ...ramp, node: previous }
        else delete entry.from
      }
      const move = moves.get(node.key)
      if (move && move.duration > 0 && (previous.x !== node.x || previous.y !== node.y)) {
        const current = this.position(entry, previous, now)
        entry.move = { ...current, at: move.at, duration: move.duration }
      } else if (previous.x !== node.x || previous.y !== node.y) delete entry.move
    })
    for (const [key, entry] of this.entries) {
      if (seen.has(key) || entry.exit) continue
      const ramp = transitions.get(key)
      if (ramp) entry.exit = ramp
      else this.entries.delete(key)
    }
  }

  private addMotion(intent: Extract<StageIntent, { kind: 'motion' }>): void {
    const entry = this.entries.get(intent.key)
    if (!entry) {
      this.warnOnce(`Motion '${intent.name}' targets missing node '${intent.key}'`)
      return
    }
    const alias = entry.node.motions?.[intent.name]
    const name = alias?.name ?? intent.name
    const args = alias ? [...alias.args, ...intent.args] : intent.args
    const motion = this.options.motions?.[name]
    if (!motion) {
      this.warnOnce(`Unknown motion '${name}'`)
      return
    }
    if (motion.loop) {
      this.warnOnce(`Looping motion '${name}' cannot run one-shot`)
      return
    }
    const params: Record<string, JsonValue> = {}
    const names = Object.keys(motion.params ?? {})
    for (const [name, spec] of Object.entries(motion.params ?? {}))
      if (spec.default !== undefined) params[name] = spec.default
    args.forEach((value, i) => {
      const name = names[i]
      if (name !== undefined) params[name] = value
    })
    entry.motions.push({
      motion,
      params,
      at: intent.at,
      seed: hash(`${intent.key}|${name}|${intent.at}`),
    })
  }

  /** Sample the picture at `now`, dropping finished animations. */
  sample(now: number): Picture {
    let idle = true
    const sprites: PresentedSprite[] = []
    const ordered = [...this.entries.values()].sort(
      (a, b) =>
        layerRank(a.node) - layerRank(b.node) ||
        (a.node.z ?? 0) - (b.node.z ?? 0) ||
        a.order - b.order,
    )
    for (const entry of ordered) {
      let alpha = entry.node.alpha ?? 1
      if (entry.enter) {
        const t = progress(entry.enter, now)
        if (t >= 1) delete entry.enter
        else {
          alpha *= t
          idle = false
        }
      }
      if (entry.exit) {
        const t = progress(entry.exit, now)
        if (t >= 1) {
          this.entries.delete(entry.key)
          continue
        }
        alpha *= 1 - t
        idle = false
      }
      const { x, y } = this.position(entry, entry.node, now)
      if (entry.move && now >= entry.move.at + entry.move.duration) delete entry.move
      else if (entry.move) idle = false
      const offset = { x: 0, y: 0, rotate: 0, scale: 1, alpha: 1 }
      entry.motions = entry.motions.filter((m) => {
        const t = clamp01(m.motion.duration > 0 ? (now - m.at) / m.motion.duration : 1)
        const s = m.motion.sample(t, m.params, mulberry32(m.seed))
        offset.x += s.x ?? 0
        offset.y += s.y ?? 0
        offset.rotate += s.rotate ?? 0
        offset.scale *= s.scale ?? 1
        offset.alpha *= s.alpha ?? 1
        return t < 1
      })
      if (entry.motions.length) idle = false
      const base = {
        key: entry.key,
        x: x + offset.x,
        y: y + offset.y,
        rotate: offset.rotate,
        scale: (entry.node.scale ?? 1) * offset.scale,
      }
      if (entry.from) {
        const t = progress(entry.from, now)
        if (t >= 1) delete entry.from
        else {
          idle = false
          const [outgoing, incoming] =
            entry.from.transition.name === 'fade'
              ? [Math.max(0, 1 - 2 * t), Math.max(0, 2 * t - 1)]
              : dissolveWeights(t)
          sprites.push({
            ...base,
            id: `${entry.key}#from`,
            node: entry.from.node,
            alpha: alpha * offset.alpha * outgoing,
          })
          alpha *= incoming
        }
      }
      sprites.push({ ...base, id: entry.key, node: entry.node, alpha: alpha * offset.alpha })
    }
    let scene: Picture['scene'] = null
    if (this.scene) {
      const t = progress(this.scene, now)
      if (t >= 1) this.scene = null
      else {
        idle = false
        scene =
          this.scene.transition.name === 'fade'
            ? { snapshot: Math.max(0, 1 - 2 * t), live: Math.max(0, 2 * t - 1) }
            : { snapshot: 1 - t, live: 1 }
      }
    }
    const shake = { x: 0, y: 0 }
    let flash: Picture['flash'] = null
    this.screen = this.screen.filter((effect) => {
      const duration = effect.duration > 0 ? effect.duration : defaultDuration(effect)
      const t = clamp01((now - effect.at) / duration)
      if (t >= 1) return false
      idle = false
      if (effect.name === 'shake') {
        const strength = (effect.args.strong === true ? 40 : 16) * (1 - t)
        shake.x += Math.sin(t * Math.PI * 14) * strength
        shake.y += Math.cos(t * Math.PI * 11) * strength * 0.5
      } else if (effect.name === 'flash') {
        flash = { color: String(effect.args.color ?? '#ffffff'), alpha: 1 - t }
      } else this.warnOnce(`Unknown screen effect '${effect.name}'`)
      return true
    })
    const ramp = (field: ScreenField): number => {
      const active = this.ramps[field]
      if (!active) return 1
      const t = clamp01((now - active.at) / active.duration)
      if (t >= 1) delete this.ramps[field]
      else idle = false
      return t
    }
    const cameraFrom = this.ramps.camera?.from ?? null
    const camera = { to: this.targets.camera, from: cameraFrom, t: easeInOut(ramp('camera')) }
    if (camera.t >= 1) camera.from = null
    const tintFrom = this.ramps.tint ? this.ramps.tint.from : null
    const tintT = ramp('tint')
    const tint = { to: this.targets.tint, from: tintT < 1 ? tintFrom : null, t: tintT }
    const weatherFrom = this.ramps.weather ? this.ramps.weather.from : null
    const weatherT = ramp('weather')
    const weather: Picture['weather'] = []
    if (weatherT < 1 && weatherFrom) weather.push({ kind: weatherFrom, alpha: 1 - weatherT })
    if (this.targets.weather) weather.push({ kind: this.targets.weather, alpha: weatherT })
    // Falling rain or snow keeps the picture changing.
    if (weather.length) idle = false
    return { sprites, scene, shake, flash, camera, tint, weather, idle }
  }

  private position(entry: Entry, node: StageNode, now: number): { x: number; y: number } {
    const move = entry.move
    if (!move) return { x: node.x, y: node.y }
    const t = easeInOut(clamp01((now - move.at) / move.duration))
    return { x: move.x + (node.x - move.x) * t, y: move.y + (node.y - move.y) * t }
  }

  private checked(transition: TransitionRef): TransitionRef {
    if (KNOWN_TRANSITIONS.has(transition.name)) return transition
    this.warnOnce(`Transition '${transition.name}' is not implemented; using dissolve`)
    return { ...transition, name: 'dissolve' }
  }

  private warnOnce(message: string): void {
    if (this.warned.has(message)) return
    this.warned.add(message)
    this.options.warn?.(message)
  }
}

function screenTargets(screen: StageScreen): ScreenTargets {
  const zoom = screen.camera?.zoom
  return {
    camera: {
      zoom: typeof zoom === 'number' && Number.isFinite(zoom) && zoom > 1 ? zoom : 1,
      focus: screen.camera?.focus ?? null,
    },
    tint: screen.tint ?? null,
    weather: screen.weather ?? null,
  }
}
function defaultDuration(effect: { name: string; args: Record<string, JsonValue> }): number {
  const explicit = effect.args.duration
  if (typeof explicit === 'number' && explicit > 0) return explicit
  return effect.name === 'shake' ? DEFAULT_SHAKE : DEFAULT_FLASH
}
function layerRank(node: StageNode): number {
  return node.layer === 'fg' ? 1 : 0
}
function sameSource(a: StageNode, b: StageNode): boolean {
  const left = typeof a.src === 'string' ? [a.src] : a.src
  const right = typeof b.src === 'string' ? [b.src] : b.src
  return left.length === right.length && left.every((src, i) => src === right[i])
}
function progress(ramp: Ramp, now: number): number {
  return clamp01((now - ramp.at) / ramp.transition.duration)
}
function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1
}
function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2
}
function hash(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}
/** Deterministic motion RNG, independent of the game's `ctx.random`. */
function mulberry32(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Cross-dissolve weights for one node whose source changed. The new picture is drawn over
 * the old one, so a symmetric `1 - t` / `t` pair lets the background show through at the midpoint
 * (combined coverage 0.75). The old picture stays opaque under the incoming one and only fades in
 * the last 30%, where it hides pixels the new silhouette does not cover; coverage stays above 0.9.
 */
export function dissolveWeights(t: number): [outgoing: number, incoming: number] {
  const tail = 0.3
  return [t < 1 - tail ? 1 : Math.max(0, (1 - t) / tail), t]
}
