/** Runtime version and supported script language contract. */
import { LANGUAGE_VERSION } from '@hoshigraph/script'

/** Runtime version. */
export const RUNTIME_VERSION = '0.0.0'

/** Script language version supported by this runtime. */
export const SUPPORTED_LANGUAGE_VERSION: string = LANGUAGE_VERSION

export type { GameConfig } from './config'
export { collectSchemas } from './plugin/collect'
export type * from './plugin/types'
export { isPluginDefinition } from './plugin/types'
