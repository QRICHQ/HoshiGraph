/** PixiJS binding: syncs sampled pictures into the Canvas layers of the layer stack (05 §1). */
import {
  type Motion,
  type Rect,
  type RenderFrame,
  SPRITE_PLACEHOLDER,
  type StageNode,
  solidColor,
  type Viewport,
} from '@hoshigraph/core'
import { Application, Container, Graphics, Sprite, type Texture } from 'pixi.js'
import { type Picture, type PresentedSprite, Reconciler } from './present'
import {
  type AssetLookup,
  backgroundPlaceholder,
  spritePlaceholder,
  TextureCache,
} from './textures'

const DEFAULT_VISIBLE = { x: 0, y: 0, w: 1920, h: 1080 }

export interface StageOptions {
  /** Element that receives the canvas; it should fill the game area. */
  host: HTMLElement
  assets: AssetLookup
  motions?: Readonly<Record<string, Motion>>
  warn?(message: string): void
}

interface Display {
  container: Container
  /** Identity of what was built: sources plus whether each texture was ready. */
  built: string
}

export class Stage {
  readonly canvas: HTMLCanvasElement
  private readonly reconciler: Reconciler
  private readonly warn: (message: string) => void
  private readonly warned = new Set<string>()
  private readonly textures: TextureCache
  private readonly displays = new Map<string, Display>()
  private readonly root = new Container()
  private readonly layers = { stage: new Container(), fg: new Container() }
  private readonly live = new Container()
  private snapshot: Sprite | null = null
  private readonly flash = new Graphics()
  private viewport: Viewport | null = null
  private dirty = true
  private lastPicture: Picture | null = null
  private revision = -1

  private constructor(
    private readonly app: Application,
    options: StageOptions,
  ) {
    const warn = options.warn ?? ((message: string) => console.warn(`[stage] ${message}`))
    this.warn = warn
    this.canvas = app.canvas
    this.reconciler = new Reconciler({ motions: options.motions ?? {}, warn })
    this.textures = new TextureCache(options.assets, () => (this.dirty = true), warn)
    this.live.addChild(this.layers.stage, this.layers.fg)
    this.root.addChild(this.live)
    app.stage.addChild(this.root, this.flash)
  }

  static async create(options: StageOptions): Promise<Stage> {
    const app = new Application()
    await app.init({
      background: '#000000',
      antialias: true,
      autoDensity: true,
      resolution: globalThis.devicePixelRatio || 1,
      autoStart: false,
      sharedTicker: false,
      width: options.host.clientWidth || 1,
      height: options.host.clientHeight || 1,
    })
    app.ticker.stop()
    app.canvas.style.position = 'absolute'
    app.canvas.style.inset = '0'
    options.host.appendChild(app.canvas)
    return new Stage(app, options)
  }

  resize(viewport: Viewport, screen: { w: number; h: number }): void {
    this.viewport = viewport
    this.app.renderer.resolution = viewport.dpr
    this.app.renderer.resize(screen.w, screen.h)
    this.root.scale.set(viewport.scale)
    this.root.position.set(viewport.origin.x, viewport.origin.y)
    // Letterbox: nothing outside the visible box is drawn.
    const mask = new Graphics()
      .rect(viewport.box.x, viewport.box.y, viewport.box.w, viewport.box.h)
      .fill('#fff')
    if (this.root.mask instanceof Container) this.root.mask.destroy()
    this.root.mask = mask
    this.app.stage.addChild(mask)
    this.flash
      .clear()
      .rect(viewport.box.x, viewport.box.y, viewport.box.w, viewport.box.h)
      .fill('#ffffff')
    this.flash.alpha = 0
    this.dirty = true
  }

  /** Apply one runtime frame and draw. Cheap when nothing changed. */
  render(frame: Pick<RenderFrame, 'now' | 'mode' | 'revision' | 'stage'>): void {
    if (
      frame.mode === 'restore' ||
      frame.stage.intents.length ||
      frame.revision !== this.revision
    ) {
      this.revision = frame.revision
      const { snapshot } = this.reconciler.apply(
        { mode: frame.mode, nodes: frame.stage.nodes, intents: frame.stage.intents },
        frame.now,
      )
      if (frame.mode === 'restore') this.dropSnapshot()
      if (snapshot) this.freeze()
      this.dirty = true
    }
    if (!this.dirty && this.lastPicture?.idle) return
    const picture = this.reconciler.sample(frame.now)
    this.draw(picture)
    this.lastPicture = picture
    this.dirty = false
    this.app.render()
  }

  /** Preload the textures of a node list, e.g. before showing a loaded save. */
  preload(nodes: readonly StageNode[]): Promise<void> {
    return this.textures.preload(nodes.flatMap(sources).filter((name) => !solidColor(name)))
  }

  /** Uses newly registered motions for later intents (hot reload, D165). */
  setMotions(motions: Readonly<Record<string, Motion>>): void {
    this.reconciler.setMotions(motions)
  }

  /** Reloads edited or changed assets on the next frame (hot reload, D165). */
  invalidate(names: Iterable<string>): void {
    this.textures.invalidate(names)
  }

  destroy(): void {
    this.dropSnapshot()
    this.textures.dispose()
    this.app.destroy({ removeView: true }, { children: true, context: true })
  }

  private freeze(): void {
    this.dropSnapshot()
    const texture = this.app.renderer.generateTexture({ target: this.live })
    const bounds = this.live.getLocalBounds()
    const sprite = new Sprite(texture)
    sprite.position.set(bounds.x, bounds.y)
    this.snapshot = sprite
    this.root.addChild(sprite)
  }
  private dropSnapshot(): void {
    if (!this.snapshot) return
    this.snapshot.destroy({ texture: true, textureSource: true })
    this.snapshot = null
  }

  private draw(picture: Picture): void {
    const used = new Set<string>()
    const counters = { stage: 0, fg: 0 }
    for (const sprite of picture.sprites) {
      used.add(sprite.id)
      const display = this.display(sprite)
      const layer = sprite.node.layer ?? 'stage'
      const parent = this.layers[layer]
      if (display.container.parent !== parent) parent.addChild(display.container)
      parent.setChildIndex(
        display.container,
        Math.min(counters[layer]++, parent.children.length - 1),
      )
      place(display.container, sprite, this.viewport?.visible ?? DEFAULT_VISIBLE)
    }
    for (const [id, display] of this.displays)
      if (!used.has(id)) {
        display.container.destroy({ children: true, context: true })
        this.displays.delete(id)
      }
    this.live.position.set(picture.shake.x, picture.shake.y)
    this.live.alpha = picture.scene?.live ?? 1
    if (this.snapshot) {
      if (picture.scene) this.snapshot.alpha = picture.scene.snapshot
      else this.dropSnapshot()
    }
    if (picture.flash) {
      this.flash.tint = picture.flash.color
      this.flash.alpha = picture.flash.alpha
    } else this.flash.alpha = 0
  }

  private display(sprite: PresentedSprite): Display {
    const built = this.signature(sprite.node)
    const existing = this.displays.get(sprite.id)
    if (existing?.built === built) return existing
    const container = this.build(sprite.node)
    if (existing) {
      existing.container.parent?.addChildAt(
        container,
        existing.container.parent.getChildIndex(existing.container),
      )
      existing.container.destroy({ children: true, context: true })
    }
    const display = { container, built }
    this.displays.set(sprite.id, display)
    return display
  }

  private signature(node: StageNode): string {
    return sources(node)
      .map(
        (name) =>
          `${name}@${this.textures.version(name)}:${solidColor(name) ? 'c' : this.textures.get(name) === undefined ? 'l' : this.textures.get(name) ? 't' : 'm'}`,
      )
      .join('|')
  }

  /** Build the display tree for a node; anchored at its own (0, 0) like a sprite. */
  private build(node: StageNode): Container {
    const root = new Container()
    const names = sources(node)
    const color = names.length === 1 && names[0] !== undefined ? solidColor(names[0]) : undefined
    const visible = this.viewport?.visible ?? DEFAULT_VISIBLE
    if (color) {
      root.addChild(new Graphics().rect(0, 0, visible.w, visible.h).fill(color))
      root.label = 'size:cover'
      return root
    }
    const textures = names.map((name) => this.textures.get(name))
    if (textures.some((t) => t === undefined)) return root // still loading
    const loaded = textures.filter((t): t is Texture => t !== null)
    // D162: a layered sprite's `base` layer is optional; any other missing layer is reported.
    const missing = names.filter(
      (name, i) => textures[i] === null && !(loaded.length && name.endsWith('/base')),
    )
    for (const name of missing) this.warnOnce(`Missing image asset '${name}'`)
    if (!loaded.length) {
      const label = node.hint?.label ?? names.join(' + ')
      root.addChild(
        node.fit === 'cover'
          ? backgroundPlaceholder(label, 1920, 1080)
          : spritePlaceholder(label, node.hint?.color),
      )
      return root
    }
    for (const texture of loaded) root.addChild(new Sprite(texture))
    return root
  }

  private warnOnce(message: string): void {
    if (this.warned.has(message)) return
    this.warned.add(message)
    this.warn(message)
  }
}

function sources(node: StageNode): string[] {
  return typeof node.src === 'string' ? [node.src] : [...node.src]
}

/**
 * Places a node's display tree (children stacked at its origin). At rest — no motion offsets,
 * rotation or alpha — its bounds equal core's `nodeBounds` (D204); `stage.test.ts` checks that.
 */
export function place(container: Container, sprite: PresentedSprite, visible: Rect): void {
  const node = sprite.node
  const placeholder =
    !container.children.length || container.children[0]?.label === 'size:placeholder'
  const size = placeholder ? null : container.getLocalBounds()
  const w = size?.width || SPRITE_PLACEHOLDER.w
  const h = size?.height || SPRITE_PLACEHOLDER.h
  if (node.fit === 'cover' || container.label === 'size:cover') {
    // Cover the visible area, centered on the node position; anchor is ignored.
    container.pivot.set(w / 2, h / 2)
    container.scale.set(Math.max(visible.w / w, visible.h / h) * sprite.scale)
  } else {
    const anchor = node.anchor ?? { x: 0.5, y: 1 }
    container.pivot.set(w * anchor.x, h * anchor.y)
    container.scale.set(sprite.scale)
  }
  container.position.set(sprite.x, sprite.y)
  container.angle = sprite.rotate
  container.alpha = sprite.alpha
}
