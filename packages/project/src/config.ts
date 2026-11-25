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
  'screens',
  'gallery',
] as const

let configRevision = 0

export async function loadConfig(
  location: ProjectLocation,
  options: import('./types').ProjectLoadOptions = {},
): Promise<{ config?: ProjectConfig; diagnostics: ProjectDiagnostic[] }> {
  const diagnostics = new ProjectDiagnostics()
  const file = 'hoshi.config.ts'
  let value: unknown
  try {
    const url = pathToFileURL(location.configPath)
    if (options.fresh) url.searchParams.set('hoshi', String(++configRevision))
    value = (
      options.loadModule ? await options.loadModule(location.configPath) : await import(url.href)
    ).default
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
      case 'screens': {
        if (!expectField(value.screens, isRecord, 'screens', 'an object', report)) break
        const screens: NonNullable<ProjectConfig['screens']> = {}
        const splash: unknown = value.screens.splash
        const title: unknown = value.screens.title
        if (splash === false) screens.splash = false
        else if (
          splash !== undefined &&
          expectField(splash, Array.isArray, 'screens.splash', 'an array or false', report)
        ) {
          screens.splash = []
          for (const [i, item] of splash.entries()) {
            const path = `screens.splash[${i}]`
            if (!expectField(item, isRecord, path, 'an object', report)) continue
            const src = expectField(
              item.src,
              assetName,
              `${path}.src`,
              'a logical asset name without extension',
              report,
            )
            if (item.duration !== undefined)
              expectField(
                item.duration,
                (v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0,
                `${path}.duration`,
                'a finite non-negative duration in milliseconds',
                report,
              )
            if (item.skippable !== undefined)
              expectField(
                item.skippable,
                (v): v is boolean => typeof v === 'boolean',
                `${path}.skippable`,
                'a boolean',
                report,
              )
            if (src)
              screens.splash.push({
                src: item.src as string,
                duration: (item.duration ?? 3000) as number,
                skippable: (item.skippable ?? true) as boolean,
              })
          }
        }
        if (title === false) screens.title = false
        else if (
          title !== undefined &&
          expectField(title, isRecord, 'screens.title', 'an object or false', report)
        ) {
          screens.title = {}
          for (const key of ['background', 'music'] as const)
            if (
              title[key] !== undefined &&
              expectField(
                title[key],
                assetName,
                `screens.title.${key}`,
                'a logical asset name without extension',
                report,
              )
            )
              screens.title[key] = title[key]
        }
        config.screens = screens
        break
      }
      case 'gallery': {
        if (!expectField(value.gallery, isRecord, 'gallery', 'an object', report)) break
        const gallery: NonNullable<ProjectConfig['gallery']> = {}
        const { cg, music, endings } = value.gallery
        if (cg !== undefined && expectField(cg, Array.isArray, 'gallery.cg', 'an array', report)) {
          gallery.cg = []
          for (const [i, asset] of cg.entries())
            if (
              expectField(
                asset,
                assetName,
                `gallery.cg[${i}]`,
                'a logical asset name without extension',
                report,
              )
            )
              gallery.cg.push(asset)
        }
        if (
          music !== undefined &&
          expectField(music, Array.isArray, 'gallery.music', 'an array', report)
        ) {
          gallery.music = []
          for (const [i, item] of music.entries()) {
            const path = `gallery.music[${i}]`
            if (!expectField(item, isRecord, path, 'an object', report)) continue
            const asset = expectField(
              item.asset,
              assetName,
              `${path}.asset`,
              'a logical asset name without extension',
              report,
            )
            const title = expectField(
              item.title,
              nonempty,
              `${path}.title`,
              'a nonempty string',
              report,
            )
            if (asset && title)
              gallery.music.push({ asset: item.asset as string, title: item.title as string })
          }
        }
        if (
          endings !== undefined &&
          expectField(endings, isRecord, 'gallery.endings', 'an object', report)
        ) {
          gallery.endings = {}
          for (const [name, title] of Object.entries(endings))
            if (
              expectField(title, nonempty, `gallery.endings.${name}`, 'a nonempty string', report)
            )
              gallery.endings[name] = title as string
        }
        config.gallery = gallery
        break
      }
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

/** D162 names are relative paths, never URLs or filenames with extensions. */
function assetName(value: unknown): value is string {
  return (
    nonempty(value) &&
    !value.includes('\\') &&
    !value.includes(':') &&
    value.split('/').every((part) => part.length > 0 && part !== '.' && part !== '..') &&
    !value.split('/').at(-1)?.includes('.')
  )
}
