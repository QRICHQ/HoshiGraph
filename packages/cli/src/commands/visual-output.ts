import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { CaptureReport, Rect } from '@hoshigraph/core'
import type { locate } from '@hoshigraph/project'
import type { CommandResult, Report } from '../report'
import type { VisualOptions } from './visual'

type Located = Awaited<ReturnType<typeof locate>>

function where({ layout, stop }: Located) {
  return `${layout.device.id}  ${stop.label} (${stop.at.file}:${stop.at.line}) at tick ${stop.tick}`
}
/** UI slots are not zoomed, so they are compared with where nodes are drawn. */
function covers(box: Rect, layout: Located['layout']) {
  return layout.nodes
    .filter((node) => !node.cover && intersects(node.shown ?? node.box, box))
    .map((node) => node.key)
}
function intersects(a: Rect, b: Rect): boolean {
  return (
    Math.min(a.x + a.w, b.x + b.w) > Math.max(a.x, b.x) &&
    Math.min(a.y + a.h, b.y + b.h) > Math.max(a.y, b.y)
  )
}

export async function layoutOutput(
  report: Report,
  located: Located,
  captured: CaptureReport['slots'] | null,
): Promise<CommandResult> {
  const { layout, stop } = located
  const slots =
    captured?.map(({ slot, box }) => ({ slot, box, covers: covers(box, layout) })) ?? null
  // Human output rounds to 0.1 design px; the JSON keeps exact values.
  const n = (value: number) => String(Math.round(value * 10) / 10)
  const boxLine = (name: string, b: Rect) => `${name}  ${n(b.x)},${n(b.y)} ${n(b.w)}×${n(b.h)}`
  return {
    output: { ok: report.ok, diagnostics: await report.json(), stop, ...layout, slots },
    human: async () =>
      `${[
        await report.human(),
        where(located),
        layout.camera &&
          `camera  zoom ${n(layout.camera.zoom)} at ${n(layout.camera.x)},${n(layout.camera.y)}${layout.camera.focus ? ` on ${layout.camera.focus}` : ''}`,
        ...layout.nodes.map((n) =>
          [
            boxLine(n.key, n.box),
            n.shown && `shown ${boxLine('', n.shown).trim()}`,
            n.outside.safe.join(', '),
          ]
            .filter(Boolean)
            .join('  '),
        ),
        ...(slots ?? []).map((s) => boxLine(s.slot, s.box)),
      ]
        .filter(Boolean)
        .join('\n')}\n`,
  }
}

async function writePng(report: Report, png: Buffer, root: string, target: string) {
  const temp = `${target}.${randomUUID()}.tmp`
  try {
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(temp, png)
    await rename(temp, target)
    return path.relative(root, target).split(path.sep).join('/')
  } catch (error) {
    report.add([{ code: 'HS5301', severity: 'error', message: String(error) }])
    return null
  } finally {
    await rm(temp, { force: true })
  }
}

export async function screenshotOutput(
  report: Report,
  located: Located,
  png: Buffer | undefined,
  {
    mcp,
    cwd,
    root,
    options,
    recorded,
  }: { mcp: boolean; cwd: string; root: string; options: VisualOptions; recorded: boolean },
): Promise<CommandResult & { image?: string }> {
  const { layout, stop, replayTick } = located
  let file: string | null = null
  const size = png ? { w: png.readUInt32BE(16), h: png.readUInt32BE(20) } : null
  if (png && report.ok && !mcp) {
    const stem =
      options.inputs && recorded
        ? `${path.parse(options.inputs).name}-${replayTick ?? stop.tick}`
        : `${stop.label}-${stop.at.line}`
    const target =
      options.out === undefined
        ? path.join(root, '.hoshi/screenshots', `${stem}-${layout.device.id.replace(':', 'x')}.png`)
        : path.resolve(cwd, options.out)
    file = await writePng(report, png, root, target)
  }
  const description = where(located)
  return {
    image: mcp ? png?.toString('base64') : undefined,
    output: {
      ok: report.ok,
      diagnostics: await report.json(),
      stop,
      device: layout.device,
      size,
      ...(mcp ? {} : { file }),
    },
    human: async () =>
      `${[await report.human(), file && size ? `${file}  ${size.w}×${size.h}  ${description}` : description].filter(Boolean).join('\n')}\n`,
  }
}
