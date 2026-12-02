import type { CharacterDefinition, PluginRuntime } from '@hoshigraph/core'
import type { BindEnvironment, LintOptions, PluginSchemas, TextRange } from '@hoshigraph/script'
import type { PluginManifest } from './plugins/manifest'

export interface ProjectLocation {
  root: string
  configPath: string
}
export interface ProjectFiles {
  scripts: string[]
  /** Project-relative entry files, present when plugins/ exists. */
  plugins?: string[]
  locks: string[]
  characters: string[]
  /** Script directories that could not be listed; compileProject refuses to compile. */
  unreadable: string[]
}
export interface ProjectConfig {
  screens?: import('@hoshigraph/core').GameConfig['screens']
  gallery?: import('@hoshigraph/core').GameConfig['gallery']
  migrate?: import('@hoshigraph/core').GameConfig['migrate']
  id?: string
  title?: string
  version?: string
  entry: string
  plugins: string[]
  aliases: Record<string, string>
  lint: LintOptions
}
export interface LoadedPlugin {
  agentsFragment?: string
  id: string
  version: string
  package: string
  dir: string
  manifest: PluginManifest
  schemas: PluginSchemas
}
export type ProjectCharacters = Record<
  string,
  BindEnvironment['characters'][string] & { name?: string; definition: CharacterDefinition }
>
export interface Project {
  logic?: string[]
  location: ProjectLocation
  files: ProjectFiles
  config: ProjectConfig
  characters: ProjectCharacters
  plugins: LoadedPlugin[]
  projectPlugins: { id: string; file: string; schemas: PluginSchemas }[]
  runtime: PluginRuntime
  env: BindEnvironment
}
export interface ProjectDiagnostic {
  code: string
  severity: 'error' | 'warning' | 'info'
  message: string
  file?: string
  range?: TextRange
}

export interface ProjectLoadOptions {
  fresh?: boolean
  loadModule?: (file: string, pluginDirectory?: string) => Promise<Record<string, unknown>>
}
