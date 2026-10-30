/** Runtime version and supported script language contract. */
import { LANGUAGE_VERSION } from '@hoshigraph/script'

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
export type { RandomState } from './expr/random'
export { mix64, SeededRandom } from './expr/random'
export { equal, isJsonValue, toText, truthy } from './expr/values'
export { collectSchemas } from './plugin/collect'
export type * from './plugin/types'
export { isPluginDefinition } from './plugin/types'
export type { Departure } from './vm/history'
export type * from './vm/save'
export type * from './vm/state'
export type { CommandHandler, CommandItem } from './vm/values'
export { Vm } from './vm/vm'
