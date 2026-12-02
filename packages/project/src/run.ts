import { createHash } from 'node:crypto'
import path from 'node:path'
import { toText, type VmOptions } from '@hoshigraph/core'
import { canonicalJson, type IRProgram, type JsonValue } from '@hoshigraph/script'
import { type Document, isAlias, isMap, isScalar, isSeq } from 'yaml'
import { ProjectDiagnostics } from './diagnostics'
import { defineEntry, errorReason } from './internal'
import { logicContent } from './logic-content'
import { readSource } from './source'
import type { Project, ProjectDiagnostic } from './types'
import { parseYaml } from './yaml'

export type RuntimeOptions = Pick<
  VmOptions,
  | 'program'
  | 'entry'
  | 'commands'
  | 'functions'
  | 'slices'
  | 'data'
  | 'characters'
  | 'game'
  | 'content'
  | 'migrate'
>

/** Validate YAML nodes before conversion can stringify keys or erase tagged collection types. */
function dataJson(doc: Document, report: (path: string) => void): JsonValue {
  const active = new Set<object>()
  function convert(node: unknown, pointer: string): JsonValue {
    if (node === null) return null
    if (typeof node !== 'object' || active.has(node)) {
      report(pointer)
      return null
    }
    active.add(node)
    try {
      if (isAlias(node)) return convert(node.resolve(doc), pointer)
      if (isScalar(node)) {
        const value: unknown = node.value
        if (
          value === null ||
          typeof value === 'boolean' ||
          typeof value === 'string' ||
          (typeof value === 'number' && Number.isFinite(value))
        )
          return value
      } else if (isSeq(node) && (!node.tag || node.tag === 'tag:yaml.org,2002:seq')) {
        return node.items.map((item, index) => convert(item, `${pointer}/${index}`))
      } else if (isMap(node) && (!node.tag || node.tag === 'tag:yaml.org,2002:map')) {
        const entries: [string, JsonValue][] = []
        const keys = new Set<string>()
        for (const pair of node.items) {
          const keyNode = isAlias(pair.key) ? pair.key.resolve(doc) : pair.key
          const value: unknown = isScalar(keyNode) ? keyNode.value : undefined
          if (typeof value !== 'string' && !(typeof value === 'number' && Number.isFinite(value))) {
            report(`${pointer}/<key>`)
            continue
          }
          const key = toText(value)
          const entryPath = `${pointer}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`
          if (keys.has(key)) {
            report(entryPath)
            continue
          }
          keys.add(key)
          entries.push([key, convert(pair.value, entryPath)])
        }
        return Object.fromEntries(entries)
      }
      report(pointer)
      return null
    } finally {
      active.delete(node)
    }
  }
  return convert(doc.contents, '')
}
export async function runtimeOptions(
  project: Project,
  program: IRProgram,
): Promise<{
  options?: RuntimeOptions
  diagnostics: ProjectDiagnostic[]
}> {
  const diagnostics = new ProjectDiagnostics()
  const data: Record<string, JsonValue> = {}
  for (const [name, relative] of Object.entries(program.data)) {
    const file = path.posix.join('data', relative)
    const source = await readSource(project.location.root, file)
    diagnostics.items.push(...source.diagnostics)
    if (source.text === undefined) continue
    const doc = parseYaml(source.text, file, diagnostics)
    if (!doc) continue
    // Preserve the parser's alias-resolution and expansion-limit errors as YAML diagnostics.
    try {
      doc.toJS({ mapAsMap: true })
    } catch (error) {
      diagnostics.report('HS5104', { reason: errorReason(error, project.location.root) }, { file })
      continue
    }
    defineEntry(
      data,
      name,
      dataJson(doc, (pointer) => diagnostics.report('HS5108', { path: pointer || '/' }, { file })),
    )
  }
  let logic: string | undefined
  if (project.logic || project.files.plugins) {
    try {
      logic = await logicContent(project.location.root, [
        ...(project.logic ?? []),
        ...project.projectPlugins.map((plugin) => plugin.file),
      ])
    } catch (error) {
      const file = project.logic ? 'logic' : 'plugins'
      diagnostics.report(
        'HS5101',
        { file, reason: errorReason(error, project.location.root) },
        { file },
      )
    }
  }
  if (diagnostics.items.length) return { diagnostics: diagnostics.items }
  const { config, runtime } = project
  const characters = Object.fromEntries(
    Object.entries(project.characters).map(([id, { name, groups }]) => [
      id,
      { ...(name === undefined ? {} : { name }), groups },
    ]),
  )
  return {
    options: {
      program,
      entry: config.entry,
      commands: runtime.commands,
      functions: runtime.functions,
      slices: runtime.slices,
      data,
      characters,
      ...(config.id === undefined
        ? {}
        : { game: { id: config.id, version: config.version ?? '0.0.0' } }),
      content: {
        ir: createHash('sha256').update(JSON.stringify(program)).digest('hex'),
        data: createHash('sha256').update(canonicalJson(data)).digest('hex'),
        characters: createHash('sha256').update(canonicalJson(characters)).digest('hex'),
        ...(logic === undefined ? {} : { logic }),
        plugins: Object.fromEntries(project.plugins.map((plugin) => [plugin.id, plugin.version])),
      },
      ...(config.migrate === undefined ? {} : { migrate: config.migrate }),
    },
    diagnostics: diagnostics.items,
  }
}
