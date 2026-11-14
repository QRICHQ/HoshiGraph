import path from 'node:path'
import type { CharacterDefinition } from '@hoshigraph/core'
import { isIdentifier, type TextRange } from '@hoshigraph/script'
import { isMap, isNode, isScalar, isSeq } from 'yaml'
import { ProjectDiagnostics } from './diagnostics'
import { comparePaths, defineEntry, expectField, isIdentifierValue, nonempty } from './internal'
import { readSource } from './source'
import type { ProjectCharacters, ProjectDiagnostic } from './types'
import { parseYaml } from './yaml'

function rangeOf(node: unknown, fallback: TextRange): TextRange {
  return isNode(node) && node.range ? { start: node.range[0], end: node.range[1] } : fallback
}
function scalar(node: unknown): unknown {
  return isScalar(node) ? node.value : undefined
}
export async function loadCharacters(
  root: string,
  files: string[],
): Promise<{ characters: ProjectCharacters; diagnostics: ProjectDiagnostic[] }> {
  const characters: ProjectCharacters = {}
  const diagnostics = new ProjectDiagnostics()
  for (const file of [...files].sort(comparePaths)) {
    const name = path.posix.basename(file, '.yaml')
    if (!isIdentifier(name)) {
      diagnostics.report('HS5106', { name }, { file })
      continue
    }
    const source = await readSource(root, file)
    diagnostics.items.push(...source.diagnostics)
    if (source.text === undefined) continue
    const doc = parseYaml(source.text, file, diagnostics)
    const whole = { start: 0, end: source.text.length }
    if (!doc) continue
    if (!isMap(doc.contents)) {
      diagnostics.report(
        'HS5104',
        { reason: 'expected a mapping' },
        { file, range: rangeOf(doc.contents, whole) },
      )
      continue
    }
    const before = diagnostics.items.length
    const check = <T>(
      value: unknown,
      predicate: (value: unknown) => value is T,
      field: string,
      expected: string,
      node: unknown,
    ): value is T =>
      expectField(value, predicate, field, expected, (path, expected) =>
        diagnostics.report('HS5105', { path, expected }, { file, range: rangeOf(node, whole) }),
      )
    const mapping = doc.contents
    const definition: CharacterDefinition = {}
    let displayName: string | undefined
    if (mapping.has('name')) {
      const node = mapping.get('name', true)
      const value = scalar(node)
      if (check(value, nonempty, 'name', 'a nonempty string', node)) displayName = value
    }
    if (displayName !== undefined) definition.name = displayName
    for (const key of ['color', 'side_image'] as const) {
      if (!mapping.has(key)) continue
      const node = mapping.get(key, true),
        value = scalar(node)
      if (check(value, nonempty, key, 'a nonempty string', node)) definition[key] = value
    }
    if (mapping.has('idle')) {
      const node = mapping.get('idle', true)
      if (check(node, isSeq, 'idle', 'an array of strings', node)) {
        definition.idle = []
        for (const [index, item] of node.items.entries()) {
          const value = scalar(item)
          if (check(value, nonempty, `idle[${index}]`, 'a nonempty string', item))
            definition.idle.push(value)
        }
      }
    }
    const groups: Record<string, string[]> = {}
    if (mapping.has('sprite')) {
      const sprite = mapping.get('sprite', true)
      if (check(sprite, isMap, 'sprite', 'a mapping', sprite)) {
        definition.sprite = { type: 'layered' }
        for (const key of ['type', 'root'] as const) {
          if (!sprite.has(key)) continue
          const node = sprite.get(key, true),
            value = scalar(node)
          if (check(value, nonempty, `sprite.${key}`, 'a nonempty string', node))
            definition.sprite[key] = value
        }
        if (sprite.has('groups')) {
          const node = sprite.get('groups', true)
          if (check(node, isMap, 'sprite.groups', 'a mapping', node)) {
            const attributes = new Map<string, string>()
            for (const pair of node.items) {
              const group = scalar(pair.key)
              if (
                !check(
                  group,
                  isIdentifierValue,
                  'sprite.groups',
                  'identifier group names',
                  pair.key,
                )
              )
                continue
              const field = `sprite.groups.${group}`
              if (!check(pair.value, isSeq, field, 'an array of identifiers', pair.value)) continue
              const values: string[] = []
              for (const [index, item] of pair.value.items.entries()) {
                const attribute = scalar(item)
                if (
                  !check(attribute, isIdentifierValue, `${field}[${index}]`, 'an identifier', item)
                )
                  continue
                const first = attributes.get(attribute)
                if (first !== undefined)
                  diagnostics.report(
                    'HS5107',
                    { name: attribute, first, second: group },
                    { file, range: rangeOf(item, whole) },
                  )
                else attributes.set(attribute, group)
                values.push(attribute)
              }
              defineEntry(groups, group, values)
            }
          }
          definition.sprite.groups = groups
        }
      }
    }
    let motions: string[] | undefined
    if (mapping.has('motions')) {
      const node = mapping.get('motions', true)
      if (check(node, isMap, 'motions', 'a mapping', node)) {
        motions = []
        definition.motions = {}
        for (const pair of node.items) {
          const motion = scalar(pair.key)
          if (check(motion, isIdentifierValue, 'motions', 'identifier motion names', pair.key)) {
            motions.push(motion)
            const value = scalar(pair.value)
            if (check(value, nonempty, `motions.${motion}`, 'a nonempty string', pair.value))
              defineEntry(definition.motions, motion, value)
          }
        }
      }
    }
    if (diagnostics.items.length === before)
      defineEntry(characters, name, {
        definition,
        groups,
        ...(displayName === undefined ? {} : { name: displayName }),
        ...(motions === undefined ? {} : { motions }),
      })
  }
  return { characters, diagnostics: diagnostics.items }
}
