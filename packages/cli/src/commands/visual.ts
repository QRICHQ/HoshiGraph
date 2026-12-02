import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  DEVICES,
  type DeviceId,
  type Rect,
  RuntimeError,
  type VmOptions,
  validateRecording,
} from '@hoshigraph/core'
import { capture, createCaptureServer, launchBrowser } from '@hoshigraph/dev-server'
import { LocationError, locate } from '@hoshigraph/project'
import { type IO, UsageError } from '../io'
import { type CommandResult, diagnosticsResult, loadProjectReport } from '../report'
import { compileAndWrite } from './compile'
import { type RunOptions, runInputs } from './run-options'

export interface VisualOptions extends RunOptions {
  at?: string
  tick?: string
  device?: string
  ui?: boolean
  out?: string
  recording?: unknown
  width?: number
}
export async function visualResult(
  io: IO,
  kind: 'layout' | 'screenshot',
  options: VisualOptions,
  mcp = false,
): Promise<CommandResult & { image?: string }> {
  const image = kind === 'screenshot'
  const id = options.device ?? '16:9'
  if (!Object.hasOwn(DEVICES, id)) throw new UsageError(`Unknown device: ${id}`)
  const device = DEVICES[id as DeviceId]
  let inputs: Awaited<ReturnType<typeof runInputs>>
  try {
    inputs = await runInputs(io.cwd, { ...options, headless: true })
  } catch (error) {
    if (error instanceof RuntimeError) throw new UsageError(error.message)
    throw error
  }
  const recording = options.recording ?? inputs.recording
  if (
    recording !== undefined &&
    (options.at !== undefined ||
      options.preset !== undefined ||
      options.choices !== undefined ||
      options.answers !== undefined)
  )
    throw new UsageError('Recording cannot be combined with --at, --preset, choices or answers')
  if (options.tick !== undefined && recording === undefined)
    throw new UsageError('--tick requires a recording')
  const match = options.at?.match(/^([^:]+)(?::([1-9]\d*))?$/)
  if (options.at !== undefined && !match?.[1]) throw new UsageError('--at requires label[:line]')
  const { project, report } = await loadProjectReport(io)
  const failed = async () => {
    const result = await diagnosticsResult(report)
    if (image && !mcp) result.output.file = null
    return result
  }
  if (!project) return failed()
  const compiled = await compileAndWrite(project, report, options)
  report.add([...compiled.diagnostics, ...compiled.writes])
  if (!compiled.compile?.program || !report.ok) return failed()
  let located: Awaited<ReturnType<typeof locate>>
  try {
    if (recording !== undefined) validateRecording(recording)
    located = await locate(
      project,
      {
        ...inputs,
        device: device.id,
        recording,
        at: match?.[1]
          ? { label: match[1], line: match[2] ? Number(match[2]) : undefined }
          : undefined,
        preset: options.preset,
        tick:
          options.tick === undefined
            ? undefined
            : options.tick.trim() === ''
              ? NaN
              : Number(options.tick),
      },
      compiled.compile.program,
    )
  } catch (error) {
    if (error instanceof LocationError) throw new UsageError(error.message)
    if (!(error instanceof RuntimeError)) throw error
    report.add([{ code: error.code, message: error.message, severity: 'error' }])
    return failed()
  }
  const { stop, save, layout, replayTick } = located
  report.add(located.diagnostics)
  let slots: { slot: string; box: Rect; covers: string[] }[] | null = null
  let png: Buffer | undefined
  if (image || options.ui !== false) {
    try {
      const browser = await launchBrowser(await io.browserEndpoint?.())
      try {
        const server = await createCaptureServer({ root: project.location.root })
        try {
          const errors = server.diagnostics.filter((d) => d.severity === 'error')
          report.add(errors)
          if (!errors.length) {
            const captured = await capture(browser, {
              url: server.url,
              device,
              width: options.width,
              image,
              frame:
                recording !== undefined && replayTick !== undefined
                  ? { recording, tick: replayTick, insets: device.insets }
                  : {
                      save,
                      insets: device.insets,
                      persistent: structuredClone(located.vm.persistent) as VmOptions['persistent'],
                      read: [...located.vm.readIds()],
                    },
            })
            report.add(captured.diagnostics)
            png = captured.png
            slots = captured.slots.map(({ slot, box }) => ({
              slot,
              box,
              covers: layout.nodes
                .filter((n) => !n.cover && intersects(n.box, box))
                .map((n) => n.key),
            }))
          }
        } finally {
          await server.close()
        }
      } finally {
        await browser.close()
      }
    } catch (error) {
      report.add([
        {
          code: 'HS5402',
          severity: 'error',
          message: error instanceof Error ? error.message : String(error),
        },
      ])
    }
  }
  let file: string | null = null
  const size = png ? { w: png.readUInt32BE(16), h: png.readUInt32BE(20) } : null
  if (png && report.ok && !mcp) {
    const stem =
      options.inputs && recording !== undefined
        ? `${path.parse(options.inputs).name}-${replayTick ?? stop.tick}`
        : `${stop.label}-${stop.at.line}`
    const target =
      options.out === undefined
        ? path.join(
            project.location.root,
            '.hoshi/screenshots',
            `${stem}-${id.replace(':', 'x')}.png`,
          )
        : path.resolve(io.cwd, options.out)
    const temp = `${target}.${randomUUID()}.tmp`
    try {
      await mkdir(path.dirname(target), { recursive: true })
      await writeFile(temp, png)
      await rename(temp, target)
      file = path.relative(project.location.root, target).split(path.sep).join('/')
    } catch (error) {
      report.add([{ code: 'HS5301', severity: 'error', message: String(error) }])
    } finally {
      await rm(temp, { force: true })
    }
  }
  const where = `${id}  ${stop.label} (${stop.at.file}:${stop.at.line}) at tick ${stop.tick}`
  const boxLine = (name: string, b: Rect) => `${name}  ${b.x},${b.y} ${b.w}×${b.h}`
  return {
    image: mcp ? png?.toString('base64') : undefined,
    output: {
      ok: report.ok,
      diagnostics: await report.json(),
      stop,
      ...(image ? { device: layout.device, size, ...(mcp ? {} : { file }) } : { ...layout, slots }),
    },
    human: async () =>
      `${[
        await report.human(),
        ...(image
          ? [file && size ? `${file}  ${size.w}×${size.h}  ${where}` : where]
          : [
              where,
              ...layout.nodes.map((n) =>
                [boxLine(n.key, n.box), n.outside.safe.join(', ')].filter(Boolean).join('  '),
              ),
              ...(slots ?? []).map((s) => boxLine(s.slot, s.box)),
            ]),
      ]
        .filter(Boolean)
        .join('\n')}\n`,
  }
}
function intersects(a: Rect, b: Rect): boolean {
  return (
    Math.min(a.x + a.w, b.x + b.w) > Math.max(a.x, b.x) &&
    Math.min(a.y + a.h, b.y + b.h) > Math.max(a.y, b.y)
  )
}
