/** Texture loading by logical asset name (D162), with generated placeholders. */
import { Assets, Container, Graphics, Text, type Texture } from 'pixi.js'

/** Resolves a logical asset name to a URL, or `undefined` when the asset does not exist. */
export type AssetLookup = (name: string) => string | undefined

const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i
/** Reserved background names that mean a solid color instead of a file. */
export function solidColor(name: string): string | undefined {
  if (name === 'black') return '#000000'
  if (name === 'white') return '#ffffff'
  return COLOR.test(name) ? name : undefined
}

export class TextureCache {
  private readonly textures = new Map<string, Texture | null>()
  private readonly pending = new Map<string, Promise<void>>()
  private readonly missing = new Set<string>()
  /** URLs handed to Pixi's asset cache, so they can be unloaded again. */
  private readonly urls = new Map<string, string>()
  /** Bumped per name on invalidation; part of the display signature and the URL query. */
  private readonly versions = new Map<string, number>()
  private disposed = false
  constructor(
    private readonly lookup: AssetLookup,
    private readonly onReady: () => void,
    private readonly warn: (message: string) => void,
  ) {}

  /** `undefined` while loading, `null` when missing or failed. */
  get(name: string): Texture | null | undefined {
    if (this.textures.has(name)) return this.textures.get(name)
    this.load(name)
    return this.textures.get(name)
  }

  /** Changes whenever the texture of `name` is reloaded, so displays built from it rebuild. */
  version(name: string): number {
    return this.versions.get(name) ?? 0
  }

  /**
   * Forgets the given names (hot reload: an asset was edited, added or removed). The next `get`
   * loads them again, with a query that bypasses the browser's HTTP cache.
   */
  invalidate(names: Iterable<string>): void {
    for (const name of names) {
      this.release(name)
      this.missing.delete(name)
      this.versions.set(name, this.version(name) + 1)
    }
    this.onReady()
  }

  /** Releases every loaded texture; the cache is unusable afterwards. */
  dispose(): void {
    this.disposed = true
    for (const name of [...this.textures.keys()]) this.release(name)
  }

  private release(name: string): void {
    const url = this.urls.get(name)
    this.textures.delete(name)
    this.pending.delete(name)
    this.urls.delete(name)
    if (url !== undefined) void Assets.unload(url).catch(() => {})
  }

  preload(names: Iterable<string>): Promise<void> {
    return Promise.all([...names].map((name) => this.load(name))).then(() => undefined)
  }

  private load(name: string): Promise<void> {
    const existing = this.pending.get(name)
    if (existing) return existing
    if (this.textures.has(name)) return Promise.resolve()
    const found = this.lookup(name)
    if (found === undefined) {
      // Missing names are reported by the stage, which knows whether a layer is optional.
      this.textures.set(name, null)
      return Promise.resolve()
    }
    const version = this.version(name)
    const url = version === 0 ? found : `${found}${found.includes('?') ? '&' : '?'}v=${version}`
    this.urls.set(name, url)
    const promise = Assets.load<Texture>(url).then(
      (texture) => {
        // A load that finished after invalidation or disposal belongs to an older version.
        if (this.disposed || this.urls.get(name) !== url) {
          void Assets.unload(url).catch(() => {})
          return
        }
        this.textures.set(name, texture)
        this.onReady()
      },
      (error: unknown) => {
        if (!this.disposed && this.urls.get(name) === url)
          this.fail(
            name,
            `Failed to load image '${name}': ${error instanceof Error ? error.message : String(error)}`,
          )
      },
    )
    this.pending.set(name, promise)
    return promise
  }

  private fail(name: string, message: string): void {
    this.textures.set(name, null)
    if (!this.missing.has(name)) {
      this.missing.add(name)
      this.warn(message)
    }
    this.onReady()
  }
}

/** Checkerboard covering a rect, labelled with the missing background's name. */
export function backgroundPlaceholder(label: string, w: number, h: number): Container {
  const root = new Container()
  const cell = 120
  const board = new Graphics().rect(0, 0, w, h).fill('#3a3d46')
  for (let y = 0; y < h; y += cell)
    for (let x = (y / cell) % 2 ? cell : 0; x < w; x += cell * 2)
      board.rect(x, y, cell, cell).fill('#454955')
  root.addChild(board)
  root.addChild(caption(label, w / 2, h / 2, 56))
  return root
}

export const SPRITE_PLACEHOLDER = { w: 560, h: 940 }

/** Character-colored silhouette, anchored by the caller like a real sprite. */
export function spritePlaceholder(label: string, color = '#8a8fa3'): Container {
  const { w, h } = SPRITE_PLACEHOLDER
  const root = new Container()
  const body = new Graphics()
    .circle(w / 2, 170, 120)
    .fill({ color })
    .roundRect(w / 2 - 210, 300, 420, h - 300, 120)
    .fill({ color })
    .roundRect(0, 0, w, h, 24)
    .stroke({ color, width: 4, alpha: 0.6 })
  root.addChild(body)
  root.addChild(caption(label, w / 2, 420, 36))
  return root
}

function caption(text: string, x: number, y: number, size: number): Text {
  const label = new Text({
    text,
    style: {
      fill: '#ffffff',
      fontSize: size,
      fontFamily: 'system-ui, sans-serif',
      stroke: { color: '#000000', width: 6 },
      align: 'center',
    },
  })
  label.anchor.set(0.5)
  label.position.set(x, y)
  return label
}
