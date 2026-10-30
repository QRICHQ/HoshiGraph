import path from 'node:path'
import { valid, validRange } from 'semver'
import type { ProjectDiagnostics } from '../diagnostics'
import { expectField, isIdentifierValue, isRecord, nonempty } from '../internal'

export interface PluginManifest {
  kind: 'plugin'
  id: string
  engine: string
  provides?: string[]
  runtime?: string
  dependsOn?: Record<string, string>
  optionalDependsOn?: Record<string, string>
}
export const semverOptions: { includePrerelease: true } = { includePrerelease: true }
function versionRange(value: unknown): value is string {
  return typeof value === 'string' && validRange(value, semverOptions) !== null
}
function runtimePath(value: unknown, dir: string): value is string {
  if (!nonempty(value) || path.isAbsolute(value)) return false
  const relative = path.relative(dir, path.resolve(dir, value))
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  )
}
export function validateManifest(
  value: unknown,
  dir: string,
  file: string,
  diagnostics: ProjectDiagnostics,
): { manifest: PluginManifest; version: string } | undefined {
  const before = diagnostics.items.length
  const report = (path: string, expected: string): void =>
    diagnostics.report('HS5202', { path, expected }, { file })
  if (!expectField(value, isRecord, 'package.json', 'an object', report)) return undefined
  const version = value.version
  const validVersion = expectField(
    version,
    (v): v is string => typeof v === 'string' && valid(v) !== null,
    'version',
    'a semver version',
    report,
  )
  const hg = value.hoshigraph
  if (!expectField(hg, isRecord, 'hoshigraph', 'a plugin manifest', report)) return undefined
  expectField(hg.kind, (v): v is 'plugin' => v === 'plugin', 'hoshigraph.kind', 'plugin', report)
  const id = hg.id
  const engine = hg.engine
  const validId = expectField(id, nonempty, 'hoshigraph.id', 'a nonempty string', report)
  const validEngine = expectField(
    engine,
    versionRange,
    'hoshigraph.engine',
    'a semver range',
    report,
  )
  let runtime: string | undefined
  if (
    Object.hasOwn(hg, 'runtime') &&
    expectField(
      hg.runtime,
      (v): v is string => runtimePath(v, dir),
      'hoshigraph.runtime',
      'a relative path inside the package',
      report,
    )
  )
    runtime = hg.runtime
  let provides: string[] | undefined
  if (
    Object.hasOwn(hg, 'provides') &&
    expectField(
      hg.provides,
      (v): v is string[] =>
        Array.isArray(v) && v.every(isIdentifierValue) && new Set(v).size === v.length,
      'hoshigraph.provides',
      'an array of unique identifier service names',
      report,
    )
  )
    provides = hg.provides
  const dependencies: Pick<PluginManifest, 'dependsOn' | 'optionalDependsOn'> = {}
  for (const field of ['dependsOn', 'optionalDependsOn'] as const) {
    if (!Object.hasOwn(hg, field)) continue
    const map = hg[field]
    if (!expectField(map, isRecord, `hoshigraph.${field}`, 'a mapping of semver ranges', report))
      continue
    const pairs: [string, string][] = []
    for (const [id, range] of Object.entries(map)) {
      if (expectField(range, versionRange, `hoshigraph.${field}.${id}`, 'a semver range', report))
        pairs.push([id, range])
    }
    dependencies[field] = Object.fromEntries(pairs)
  }
  if (diagnostics.items.length !== before || !validVersion || !validId || !validEngine)
    return undefined
  return {
    version,
    manifest: {
      kind: 'plugin',
      id,
      engine,
      ...(provides === undefined ? {} : { provides }),
      ...(runtime === undefined ? {} : { runtime }),
      ...dependencies,
    },
  }
}
