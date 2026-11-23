/** Runtime version and supported script language contract. */
import { LANGUAGE_VERSION } from '@hoshigraph/script'

export type { JsonValue } from '@hoshigraph/script'
export { collectEndings } from '@hoshigraph/script'

export { RUNTIME_VERSION } from './version'

/** Script language version supported by this runtime. */
export const SUPPORTED_LANGUAGE_VERSION: string = LANGUAGE_VERSION

export type { GameConfig } from './config'
export type { RuntimeCode, RuntimeParameters } from './diagnostics'
export { DiagnosticCode, DiagnosticMessages, RuntimeError } from './diagnostics'
export type { ResolvedTarget } from './expr/assign'
export { assignPath, resolveTarget } from './expr/assign'
export type { Effect, EvalEnv, EvalFunction } from './expr/evaluate'
export { binary, evaluate, evaluateCallStatement } from './expr/evaluate'
export type { Random, RandomState } from './expr/random'
export { mix64, SeededRandom } from './expr/random'
export { equal, isJsonValue, toText, truthy } from './expr/values'
export { isDecision, parseAnswers, scripted, sequence } from './headless/answers'
export type { AnswerResult } from './headless/drive'
export { applyAnswer, drive } from './headless/drive'
export type { StateCapture } from './headless/hash'
export { stateHash } from './headless/hash'
export type { RecorderLoadResult } from './headless/recorder'
export { Recorder } from './headless/recorder'
export { validateRecording } from './headless/recording'
export { replay } from './headless/replay'
export { roundTrip } from './headless/round-trip'
export type * from './headless/types'
export { createPluginHost } from './plugin/host'
export type * from './plugin/types'
export { isPluginDefinition } from './plugin/types'
export type { RenderHost, RenderHostOptions } from './render/host'
export { createRenderHost } from './render/host'
export type * from './render/types'
export type { Rect, ScaleMode, Size, Viewport, ViewportOptions } from './render/viewport'
export { computeViewport, DESIGN, toDesign } from './render/viewport'
export {
  applyPreset,
  type ExecutionWhere,
  executionWhere,
  jumpState,
  patchState,
  type SourceLocation,
  type StatePatch,
  type StatePreset,
  sourceLocation,
  validatePreset,
  validatePresetVars,
} from './vm/debug'
export type { BacklogEntry, Departure } from './vm/history'
export { type ReloadReport, reloadVm } from './vm/reload'
export type * from './vm/save'
export type * from './vm/state'
export type { CallValue, CharacterValue, CommandHandler, CommandItem, TextRun } from './vm/values'
export { Vm } from './vm/vm'
