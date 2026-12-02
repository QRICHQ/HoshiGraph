import {
  DEVICES,
  type DeviceId,
  type DeviceSpec,
  type Recording,
  RuntimeError,
  type VmOptions,
  validateRecording,
} from '@hoshigraph/core'
import { captureFrame } from '@hoshigraph/dev-server'
import { LocationError, locate } from '@hoshigraph/project'
import { type IO, UsageError } from '../io'
import { type CommandResult, diagnosticsResult, loadProjectReport } from '../report'
import { compileAndWrite } from './compile'
import { type RunOptions, runInputs } from './run-options'
import { layoutOutput, screenshotOutput } from './visual-output'

export interface VisualOptions extends RunOptions {
  at?: string
  tick?: string
  device?: string
  ui?: boolean
  out?: string
  recording?: unknown
  width?: number
}

async function parseVisualOptions(cwd: string, options: VisualOptions) {
  const id = options.device ?? '16:9'
  if (!Object.hasOwn(DEVICES, id)) throw new UsageError(`Unknown device: ${id}`)
  const device = DEVICES[id as DeviceId]
  let inputs: Awaited<ReturnType<typeof runInputs>>
  try {
    inputs = await runInputs(cwd, { ...options, headless: true })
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
  const at = match?.[1]
    ? { label: match[1], line: match[2] ? Number(match[2]) : undefined }
    : undefined
  const tick =
    options.tick === undefined ? undefined : options.tick.trim() === '' ? NaN : Number(options.tick)
  return {
    device,
    recording,
    location: {
      answers: inputs.answers,
      seed: inputs.seed,
      at,
      tick,
      preset: options.preset,
      device: device.id,
    },
  }
}

function frameAt(
  located: Awaited<ReturnType<typeof locate>>,
  device: DeviceSpec,
  recording?: Recording,
) {
  return recording !== undefined && located.replayTick !== undefined
    ? { recording, tick: located.replayTick, insets: device.insets }
    : {
        save: located.save,
        insets: device.insets,
        persistent: structuredClone(located.vm.persistent) as VmOptions['persistent'],
        read: [...located.vm.readIds()],
      }
}

export async function visualResult(
  io: IO,
  kind: 'layout' | 'screenshot',
  options: VisualOptions,
  mcp = false,
): Promise<CommandResult & { image?: string }> {
  const image = kind === 'screenshot'
  const { device, recording, location } = await parseVisualOptions(io.cwd, options)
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
    located = await locate(project, { ...location, recording }, compiled.compile.program)
  } catch (error) {
    if (error instanceof LocationError) throw new UsageError(error.message)
    if (!(error instanceof RuntimeError)) throw error
    report.add([{ code: error.code, message: error.message, severity: 'error' }])
    return failed()
  }
  report.add(located.diagnostics)
  const root = project.location.root
  let captured: Awaited<ReturnType<typeof captureFrame>> | undefined
  if (image || options.ui !== false) {
    captured = await captureFrame({
      root,
      browserEndpoint: io.browserEndpoint,
      device,
      width: options.width,
      image,
      frame: frameAt(located, device, recording),
    })
    report.add(captured.diagnostics)
  }
  return image
    ? screenshotOutput(report, located, captured?.png, {
        mcp,
        cwd: io.cwd,
        root,
        options,
        recorded: recording !== undefined,
      })
    : layoutOutput(report, located, captured?.slots ?? null)
}
