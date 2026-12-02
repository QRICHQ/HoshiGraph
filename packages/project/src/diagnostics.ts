import type { DefinitionProblem as HostDefinitionProblem, ServiceIssue } from '@hoshigraph/core'
import { comparePaths } from './internal'
import type { ProjectDiagnostic } from './types'

/** Compile diagnostics arrive per pass; print them in source order (code-unit path order). */
export function byDiagnosticSource(a: ProjectDiagnostic, b: ProjectDiagnostic): number {
  return (
    comparePaths(a.file ?? '', b.file ?? '') ||
    (a.range?.start ?? 0) - (b.range?.start ?? 0) ||
    comparePaths(a.code, b.code)
  )
}

type DefinitionProblem = HostDefinitionProblem | { kind: 'shape' } | { kind: 'id'; actual: string }
function definitionProblem(problem: DefinitionProblem): string {
  switch (problem.kind) {
    case 'shape':
      return 'expected an object with string id and setup function'
    case 'id':
      return `runtime id ${problem.actual} does not match the manifest`
    case 'async-setup':
      return 'setup must be synchronous'
    case 'setup-threw':
      return `setup threw: ${problem.message}`
    case 'duplicate-plugin':
      return 'duplicate plugin id'
    case 'invalid':
      return `invalid ${problem.registry} registration ${problem.name}: ${problem.reason}`
    case 'duplicate':
      return `duplicate ${problem.registry} registration: ${problem.name}`
  }
}
export const DiagnosticCode = {
  /** No ancestor contains a configuration file. */
  ProjectNotFound: 'HS5001',
  /** Configuration import or evaluation failed. */
  ConfigLoad: 'HS5002',
  /** Configuration has no object default export. */
  ConfigObject: 'HS5003',
  /** A known configuration field is invalid. */
  ConfigField: 'HS5004',
  /** An unknown top-level configuration field is ignored. */
  ConfigUnknown: 'HS5005',
  /** Successful compilation has no configured entry label. */
  EntryMissing: 'HS5006',
  /** `gallery.endings` names an ending no `@end` uses. */
  EndingUnknown: 'HS5007',
  /** A source cannot be read as strict UTF-8. */
  SourceRead: 'HS5101',
  /** A misplaced script or symbolic link is ignored. */
  SourceIgnored: 'HS5102',
  /** A single-file plugin must use its file stem as its id. */
  PluginFileId: 'HS5103',
  /** Character YAML is malformed or is not a mapping. */
  CharacterYaml: 'HS5104',
  /** A character field is invalid. */
  CharacterField: 'HS5105',
  /** A character file stem is not an identifier. */
  CharacterName: 'HS5106',
  /** An attribute belongs to more than one group. */
  CharacterAttribute: 'HS5107',
  DataJson: 'HS5108',
  LogicLoad: 'HS5109',
  /** No package manifest was found in ancestor node_modules. */
  PluginMissing: 'HS5201',
  /** A plugin manifest field is invalid. */
  PluginManifest: 'HS5202',
  /** A runtime module failed to import. */
  PluginImport: 'HS5203',
  /** A definition or its synchronous registrations are invalid. */
  PluginDefinition: 'HS5204',
  /** The engine version does not satisfy a plugin range. */
  PluginEngine: 'HS5205',
  /** A required dependency did not load. */
  PluginDependency: 'HS5206',
  /** A loaded dependency has an incompatible version. */
  PluginVersion: 'HS5207',
  /** Loaded plugin dependencies contain a cycle. */
  PluginCycle: 'HS5208',
  PluginDuplicate: 'HS5209',
  PluginService: 'HS5210',
  /** A file could not be written or removed. */
  WriteFailed: 'HS5301',
  /** A lock file needs updating under --frozen. */
  LockOutdated: 'HS5302',
  AgentsOutdated: 'HS5303',
  AgentsMarkers: 'HS5304',
} as const
function serviceProblem(issue: ServiceIssue): string {
  switch (issue.kind) {
    case 'undeclared-provide':
      return `service ${issue.service} is not declared in provides`
    case 'duplicate-provider':
      return `service ${issue.service} is already provided by ${issue.provider}`
    case 'not-provided':
      return `declared service ${issue.service} was not provided`
    case 'missing':
      return `service ${issue.service} is unavailable`
    case 'undeclared-use':
      return `service ${issue.service} provider ${issue.provider} is not a declared dependency`
  }
}
export const DiagnosticMessages = {
  HS5108: ({ path }: { path: string }): string =>
    `Data value at ${path} is not representable as JSON`,
  HS5109: ({ reason }: { reason: string }): string => `Cannot load logic module: ${reason}`,
  HS5209: ({ id }: { id: string }): string => `Duplicate plugin id ${id}`,
  HS5210: ({ id, ...issue }: ServiceIssue & { id: string }): string =>
    `Plugin ${id}: ${serviceProblem(issue)}`,
  HS5001: ({ dir }: { dir: string }): string =>
    `No hoshi.config.ts found in ${dir} or any parent directory`,
  HS5002: ({ reason }: { reason: string }): string => `hoshi.config.ts failed to load: ${reason}`,
  HS5003: (): string => 'hoshi.config.ts must default-export a config object (use defineGame)',
  HS5004: ({ path, expected }: { path: string; expected: string }): string =>
    `Invalid config field ${path}: expected ${expected}`,
  HS5005: ({ path }: { path: string }): string => `Unknown config field ${path}`,
  HS5006: ({ label }: { label: string }): string =>
    `Entry label ${label} does not exist; set entry in hoshi.config.ts`,
  HS5007: ({ name }: { name: string }): string =>
    `gallery.endings.${name} names an ending that no @end uses`,
  HS5101: ({ file, reason }: { file: string; reason: string }): string =>
    `Cannot read ${file}: ${reason}`,
  HS5102: ({
    file,
    reason,
  }: {
    file: string
    reason: 'scripts belong in scripts/' | 'symbolic links are not followed'
  }): string => `${file} is not part of the project: ${reason}`,
  HS5103: ({ id, actual }: { id: string; actual: string }): string =>
    `Plugin id ${actual} does not match the file name; expected ${id}`,
  HS5104: ({ reason }: { reason: string }): string => `Invalid YAML: ${reason}`,
  HS5105: ({ path, expected }: { path: string; expected: string }): string =>
    `Invalid character field ${path}: expected ${expected}`,
  HS5106: ({ name }: { name: string }): string =>
    `Character file name ${name} is not an identifier`,
  HS5107: ({ name, first, second }: { name: string; first: string; second: string }): string =>
    `Attribute ${name} appears in groups ${first} and ${second}`,
  HS5201: ({ name }: { name: string }): string => `Plugin package ${name} not found`,
  HS5202: ({ path, expected }: { path: string; expected: string }): string =>
    `Invalid plugin manifest field ${path}: expected ${expected}`,
  HS5203: ({ id, reason }: { id: string; reason: string }): string =>
    `Plugin ${id} runtime failed to load: ${reason}`,
  HS5204: ({ id, problem }: { id: string; problem: DefinitionProblem }): string =>
    `Plugin ${id} has an invalid definition: ${definitionProblem(problem)}`,
  HS5205: ({ id, range, version }: { id: string; range: string; version: string }): string =>
    `Plugin ${id} requires engine ${range}; this engine is ${version}`,
  HS5206: ({ id, dependency, range }: { id: string; dependency: string; range: string }): string =>
    `Plugin ${id} depends on ${dependency} ${range}, which is not loaded`,
  HS5207: ({
    id,
    dependency,
    range,
    version,
  }: {
    id: string
    dependency: string
    range: string
    version: string
  }): string => `Plugin ${id} requires ${dependency} ${range}; found ${version}`,
  HS5208: ({ cycle }: { cycle: string[] }): string =>
    `Plugin dependency cycle: ${cycle.join(' -> ')}`,
  HS5301: ({ file, reason }: { file: string; reason: string }): string =>
    `Cannot write ${file}: ${reason}`,
  HS5302: ({ file }: { file: string }): string =>
    `${file} is out of date; run hoshi check without --frozen and commit the result`,
  HS5303: (): string => 'AGENTS.md is out of date; run hoshi agents sync',
  HS5304: (): string => 'Expected exactly one ordered pair of generated markers in AGENTS.md',
} as const
export type ProjectCode = keyof typeof DiagnosticMessages
export type MessageParameters<K extends ProjectCode> = Parameters<(typeof DiagnosticMessages)[K]>[0]
const severities: Record<ProjectCode, ProjectDiagnostic['severity']> = {
  HS5001: 'error',
  HS5002: 'error',
  HS5003: 'error',
  HS5004: 'error',
  HS5005: 'warning',
  HS5006: 'error',
  HS5007: 'warning',
  HS5101: 'error',
  HS5102: 'warning',
  HS5103: 'error',
  HS5104: 'error',
  HS5105: 'error',
  HS5106: 'error',
  HS5107: 'error',
  HS5108: 'error',
  HS5109: 'error',
  HS5201: 'error',
  HS5202: 'error',
  HS5203: 'error',
  HS5204: 'error',
  HS5205: 'error',
  HS5206: 'error',
  HS5207: 'error',
  HS5208: 'error',
  HS5209: 'error',
  HS5210: 'error',
  HS5301: 'error',
  HS5302: 'error',
  HS5303: 'warning',
  HS5304: 'error',
}
export class ProjectDiagnostics {
  readonly items: ProjectDiagnostic[] = []
  report<K extends ProjectCode>(
    code: K,
    params: MessageParameters<K>,
    location: Pick<ProjectDiagnostic, 'file' | 'range'> = {},
  ): void {
    this.items.push({
      code,
      severity: severities[code],
      message: (DiagnosticMessages[code] as (params: MessageParameters<K>) => string)(params),
      ...location,
    })
  }
}
