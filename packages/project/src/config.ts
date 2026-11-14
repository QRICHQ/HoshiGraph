import { pathToFileURL } from 'node:url'
import { type LintCode, type LintOptions, lintCodes } from '@hoshigraph/script'
import { ProjectDiagnostics } from './diagnostics'
import { errorReason, expectField, isPackageName, isRecord, nonempty } from './internal'
import type { ProjectConfig, ProjectDiagnostic, ProjectLocation } from './types'

const configFields = [
  'id',
  'title',
  'version',
  'entry',
  'plugins',
  'aliases',
  'lint',
  'migrate',
] as const

let configRevision = 0

export async function loadConfig(
  location: ProjectLocation,
  options: { fresh?: boolean } = {},
): Promise<{ config?: ProjectConfig; diagnostics: ProjectDiagnostic[] }> {
  const diagnostics = new ProjectDiagnostics()
  const file = 'hoshi.config.ts'
  let value: unknown
  try {
    const url = pathToFileURL(location.configPath)
    if (options.fresh) url.searchParams.set('hoshi', String(++configRevision))
    value = (await import(url.href)).default
  } catch (error) {
    diagnostics.report('HS5002', { reason: errorReason(error, location.root) }, { file })
    return { diagnostics: diagnostics.items }
  }
  if (!isRecord(value) || typeof value.then === 'function') {
    diagnostics.report('HS5003', undefined, { file })
    return { diagnostics: diagnostics.items }
  }
  const report = (path: string, expected: string): void =>
    diagnostics.report('HS5004', { path, expected }, { file })
  const config: ProjectConfig = { entry: 'start', plugins: [], aliases: {}, lint: {} }
  for (const field of configFields) {
    if (!Object.hasOwn(value, field)) continue
    switch (field) {
      case 'migrate': {
        if (typeof value.migrate === 'function')
          config.migrate = value.migrate as NonNullable<ProjectConfig['migrate']>
        else report('migrate', 'a function')
        break
      }
      case 'id':
      case 'title':
      case 'version': {
        if (expectField(value[field], nonempty, field, 'a nonempty string', report))
          config[field] = value[field]
        break
      }
      case 'entry': {
        if (expectField(value.entry, isRecord, 'entry', 'an object with label', report)) {
          if (expectField(value.entry.label, nonempty, 'entry.label', 'a nonempty string', report))
            config.entry = value.entry.label
        }
        break
      }
      case 'plugins': {
        if (
          expectField(value.plugins, Array.isArray, 'plugins', 'an array of package names', report)
        ) {
          const seen = new Set<string>()
          value.plugins.forEach((name: unknown, index: number) => {
            if (
              !expectField(name, isPackageName, `plugins[${index}]`, 'an npm package name', report)
            )
              return
            if (seen.has(name)) report(`plugins[${index}]`, 'a unique package name')
            seen.add(name)
            config.plugins.push(name)
          })
        }
        break
      }
      case 'aliases': {
        if (expectField(value.aliases, isRecord, 'aliases', 'a mapping of strings', report)) {
          const aliases: [string, string][] = []
          for (const [name, target] of Object.entries(value.aliases)) {
            if (
              expectField(
                target,
                (v): v is string => typeof v === 'string',
                `aliases.${name}`,
                'a string',
                report,
              )
            )
              aliases.push([name, target])
          }
          config.aliases = Object.fromEntries(aliases)
        }
        break
      }
      case 'lint': {
        if (expectField(value.lint, isRecord, 'lint', 'a mapping of lint severities', report)) {
          const severity: NonNullable<LintOptions['severity']> = {}
          for (const [code, level] of Object.entries(value.lint)) {
            if (
              !expectField(
                code,
                (v): v is LintCode =>
                  typeof v === 'string' && (lintCodes as readonly string[]).includes(v),
                `lint.${code}`,
                'a lint diagnostic code',
                report,
              )
            )
              continue
            if (
              expectField(
                level,
                (v): v is 'off' | 'info' | 'warning' | 'error' =>
                  typeof v === 'string' && ['off', 'info', 'warning', 'error'].includes(v),
                `lint.${code}`,
                'off, info, warning, or error',
                report,
              )
            )
              severity[code] = level
          }
          config.lint = { severity }
        }
        break
      }
    }
  }
  for (const field of Object.keys(value)) {
    if (!configFields.some((known) => known === field))
      diagnostics.report('HS5005', { path: field }, { file })
  }
  return {
    ...(diagnostics.items.some((d) => d.severity === 'error') ? {} : { config }),
    diagnostics: diagnostics.items,
  }
}
