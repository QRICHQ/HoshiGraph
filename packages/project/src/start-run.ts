import { applyPreset, jumpState, Recorder, Vm, type VmOptions } from '@hoshigraph/core'
import { readPreset } from './presets'
export class LocationError extends Error {}
export async function startRun(
  root: string,
  base: VmOptions,
  options: { from?: string; preset?: string; record?: string },
): Promise<{ vm: Vm; entry: string; recorder?: Recorder }> {
  if (options.preset === undefined) {
    const vmOptions = { ...base, entry: options.from ?? base.entry }
    const recorder = options.record === undefined ? undefined : Recorder.start(vmOptions)
    return { entry: vmOptions.entry, vm: recorder?.vm ?? Vm.start(vmOptions), recorder }
  }
  try {
    const preset = await readPreset(root, options.preset)
    const entry = options.from ?? preset.from ?? base.entry
    const applied = applyPreset(base, preset)
    const save =
      options.from === undefined
        ? applied.save
        : jumpState(base.program, applied.save, options.from)
    const vmOptions = { ...base, persistent: applied.persistent }
    const loaded =
      options.record === undefined ? Vm.load(vmOptions, save) : Recorder.load(vmOptions, save)
    if (loaded.kind !== 'resumed') throw new Error('Unable to resume the preset save')
    return 'recorder' in loaded
      ? { entry, vm: loaded.recorder.vm, recorder: loaded.recorder }
      : { entry, vm: loaded.vm }
  } catch (error) {
    throw new LocationError(
      `Cannot apply preset ${options.preset}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}
