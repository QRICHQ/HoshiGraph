import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  applyCamera,
  type CameraView,
  cameraView,
  computeViewport,
  createRenderHost,
  DEVICES,
  type DeviceId,
  type Edge,
  edgesOutside,
  focusPoint,
  type Insets,
  insetsInDesign,
  nodeBounds,
  nodeSolidColor,
  type Rect,
  type Size,
  type StageNode,
  type StageScreen,
  stackSize,
  type Vm,
} from '@hoshigraph/core'
import type { IRProgram, SrcRef } from '@hoshigraph/script'
import { imageSize } from 'image-size'
import { scanAssets } from './assets'
import type { Project, ProjectDiagnostic } from './types'

function readImageSize(file: string): Size | null {
  try {
    const { width, height } = imageSize(readFileSync(file))
    return width && height ? { w: width, h: height } : null
  } catch {
    return null
  }
}

export interface Layout {
  device: { id: DeviceId; screen: Size; dpr: number }
  design: Size
  safe: Rect
  visible: Rect
  insets: Insets
  /** Present while the camera is zoomed in: the design point at the visible center, and the zoom. */
  camera?: CameraView & { focus: string | null }
  hotspots: never[]
  nodes: {
    key: string
    layer: 'stage' | 'fg'
    z: number
    src: string[]
    /** Stage position, before the camera; the safe-area check uses this box. */
    box: Rect
    /** Where the node is drawn under the camera; present only while the camera is zoomed in. */
    shown?: Rect
    cover: boolean
    missing: boolean
    outside: { safe: Edge[]; visible: Edge[] }
  }[]
}
interface LayoutInspector {
  layout(nodes: readonly StageNode[], screen?: StageScreen): Layout
  inspect(
    vm: Vm,
    program: IRProgram,
    src?: SrcRef,
  ): { layout: Layout; diagnostics: ProjectDiagnostic[] }
}
export async function createLayoutInspector(
  project: Project,
  id: DeviceId = '16:9',
): Promise<LayoutInspector> {
  const { screen: device, dpr, insets } = DEVICES[id]
  const viewport = computeViewport({ screen: device, dpr, insets })
  const assets = await scanAssets(project.location.root, { warn: () => {} })
  const sizes = new Map<string, Size | null>()
  const host = createRenderHost({
    runtime: project.runtime,
    characters: Object.fromEntries(
      Object.entries(project.characters).map(([id, value]) => [id, value.definition]),
    ),
  })
  function size(name: string) {
    if (!Object.hasOwn(assets, name)) return null
    let cached = sizes.get(name)
    if (cached === undefined) {
      cached = readImageSize(
        path.join(project.location.root, decodeURIComponent(assets[name] ?? '')),
      )
      sizes.set(name, cached)
    }
    return cached
  }
  function layout(frameNodes: readonly StageNode[], screen: StageScreen = {}): Layout {
    const nodes: Layout['nodes'] = frameNodes.map((node) => {
      const src = typeof node.src === 'string' ? [node.src] : [...node.src]
      const color = nodeSolidColor(node)
      const layers = src.map(size)
      const natural = stackSize(layers)
      const cover = node.fit === 'cover' || !!color
      const box = nodeBounds(node, natural, viewport)
      const missing =
        !color && (!natural || layers.some((s, i) => !s && !src[i]?.endsWith('/base')))
      return {
        key: node.key,
        layer: node.layer ?? 'stage',
        z: node.z ?? 0,
        src,
        box,
        missing,
        cover,
        outside: {
          safe: cover ? [] : edgesOutside(box, viewport.safe),
          visible: cover ? [] : edgesOutside(box, viewport.visible),
        },
      }
    })
    nodes.sort((a, b) => Number(a.layer === 'fg') - Number(b.layer === 'fg') || a.z - b.z)
    const camera = frameCamera(screen, nodes)
    if (camera)
      for (const node of nodes) node.shown = applyCamera(node.box, camera, viewport.visible)
    return {
      device: { id, screen: device, dpr },
      design: viewport.design,
      safe: viewport.safe,
      visible: viewport.visible,
      insets: insetsInDesign(viewport),
      ...(camera ? { camera } : {}),
      nodes,
      hotspots: [],
    }
  }
  /** Mirrors the stage: zoom around the focus node's face height, kept inside the visible area. */
  function frameCamera(screen: StageScreen, nodes: Layout['nodes']): Layout['camera'] {
    const zoom = screen.camera?.zoom ?? 1
    if (!(zoom > 1)) return undefined
    const focus = screen.camera?.focus ?? null
    const target = focus === null ? undefined : nodes.find((node) => node.key === focus)
    const view = cameraView(viewport.visible, zoom, target ? focusPoint(target.box) : null)
    return { ...view, focus: target ? focus : null }
  }
  const check = safeAreaDiagnostics(project)
  return {
    layout,
    inspect(vm, program, src) {
      const { stage } = host.frame(vm, 'restore')
      const frame = layout(stage.nodes, stage.screen)
      return { layout: frame, diagnostics: check(frame.nodes, program, src) }
    },
  }
}

function safeAreaDiagnostics(
  project: Project,
): (nodes: Layout['nodes'], program: IRProgram, src?: SrcRef) => ProjectDiagnostic[] {
  const severity = project.config.lint.severity?.HS4105 ?? 'warning'
  let previous = new Map<string, string>()
  return (nodes, program, src) => {
    const diagnostics: ProjectDiagnostic[] = [],
      current = new Map<string, string>()
    for (const node of nodes) {
      if (severity === 'off' || !node.outside.safe.length) continue
      const box = JSON.stringify(node.box)
      current.set(node.key, box)
      if (previous.get(node.key) !== box)
        diagnostics.push({
          code: 'HS4105',
          severity,
          message: `Node ${node.key} extends outside the safe area (${node.outside.safe.join(', ')}), box ${box}`,
          ...(src ? { file: program.files[src.f], range: { start: src.s, end: src.e } } : {}),
        })
    }
    previous = current
    return diagnostics
  }
}
