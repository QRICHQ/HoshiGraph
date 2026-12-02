/// <reference types="node" />
/** Shared fixtures and assertion helpers; no sample source is copied into the package. */
import { readdirSync, readFileSync } from 'node:fs'
import { expect } from 'vitest'
import type { BindEnvironment } from './bind/registry'
import { compile } from './compile'
import { applyFixes } from './edit'
import { format } from './format'
import { fingerprint } from './format/fingerprint'
import {
  LineIndex,
  type ParseResult,
  parse,
  print,
  type SyntaxElement,
  type SyntaxKind,
  SyntaxNode,
  SyntaxToken,
} from './index'
import type { IRNode, IRProgram } from './ir/types'
import { testEnvironment } from './test-environment'

// The four syntax stress-test samples, kept as projects for the loader tests.
const fixtureRoot = new URL('../../project/src/__fixtures__/projects/', import.meta.url)
export const fixtures: { name: string; text: string }[] = readdirSync(fixtureRoot, {
  recursive: true,
})
  .map(String)
  .filter((path) => path.includes('/scripts/') && path.endsWith('.hoshi'))
  .sort()
  .map((path) => ({
    name: path.replace('/scripts/', '-').replace('.hoshi', ''),
    text: readFileSync(new URL(path, fixtureRoot), 'utf8'),
  }))

export function descendants(root: SyntaxElement, kind?: SyntaxKind): SyntaxElement[] {
  const result: SyntaxElement[] = []
  const stack = [root]
  while (stack.length) {
    const current = stack.pop()
    if (!current) break
    if (!kind || current.kind === kind) result.push(current)
    if (current instanceof SyntaxNode) stack.push(...[...current.children()].reverse())
  }
  return result
}

export function clean(text: string): SyntaxNode {
  const result = parse(text)
  expect(result.diagnostics).toEqual([])
  expect(print(result.root)).toBe(text)
  return result.root
}

export function kinds(text: string): SyntaxKind[] {
  return descendants(clean(text)).map((element) => element.kind)
}

export function validRanges(text: string): void {
  const result = parse(text)
  expect(print(result)).toBe(text)
  const index = new LineIndex(text)
  const seen = new Set<string>()
  for (const diagnostic of result.diagnostics) {
    const key = `${index.positionAt(diagnostic.range.start).line}:${diagnostic.code}`
    expect(seen.has(key), key).toBe(false)
    seen.add(key)
    expect(diagnostic.range.start).toBeGreaterThanOrEqual(0)
    expect(diagnostic.range.end).toBeGreaterThan(diagnostic.range.start)
    expect(diagnostic.range.end).toBeLessThanOrEqual(text.length)
    if (diagnostic.fix) {
      expect(diagnostic.fix.range.start).toBeGreaterThanOrEqual(0)
      expect(diagnostic.fix.range.end).toBeLessThanOrEqual(text.length)
    }
  }
}

export function nodes(root: SyntaxNode, kind: string): SyntaxNode[] {
  const result: SyntaxNode[] = []
  const stack = [root]
  while (stack.length) {
    const current = stack.pop()
    if (!current) break
    if (current.kind === kind) result.push(current)
    for (const child of current.children()) if (child instanceof SyntaxNode) stack.push(child)
  }
  return result
}

export function cleanResult(text: string): ParseResult {
  const result = parse(text)
  expect(print(result)).toBe(text)
  expect(result.diagnostics).toEqual([])
  return result
}

/** Preserve the review tests' round-trip-first assertion order. */
export function cleanReviewed(text: string): SyntaxNode {
  const result = parse(text)
  expect(print(result)).toBe(text)
  expect(result.diagnostics).toEqual([])
  return result.root
}

export function find(root: SyntaxNode, kind: SyntaxKind, text: string): SyntaxElement {
  const result = descendants(root, kind).find((element) => print(element) === text)
  expect(result, `${kind}: ${JSON.stringify(text)}`).toBeDefined()
  return result ?? root
}

/** Seeded xorshift32; failure reports include the iteration for reproduction. */
export function randomGenerator(seed: number): () => number {
  let state = seed
  return () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return (state >>> 0) / 0x100000000
  }
}

/** Syntax-only automatic repairs allowed by formatter F3. */
export function formatInput(text: string): string {
  return applyFixes(
    text,
    parse(text).diagnostics.flatMap((d) =>
      (d.code === 'HS1001' || d.code === 'HS1002') && d.fix ? [d.fix] : [],
    ),
  )
}

/** Check token and tree preservation independently of the formatter's runtime guard. */
export function formatProperties(text: string): string {
  const fixed = formatInput(text)
  const result = format(text)
  const before = parse(fixed).root
  const after = parse(result.text).root
  const significant = (root: SyntaxNode): unknown =>
    descendants(root)
      .filter(
        (e): e is SyntaxToken =>
          e instanceof SyntaxToken && !['Whitespace', 'Newline', 'Bom'].includes(e.kind),
      )
      .map((e) => [
        e.kind,
        e.kind === 'RawText'
          ? e.text.replace(/\r\n?/g, '\n').replace(/^ */gm, '').replace(/\n$/, '')
          : e.text,
      ])
  expect(significant(after)).toEqual(significant(before))
  expect(fingerprint(after)).toBe(fingerprint(before))
  expect(format(result.text).text).toBe(result.text)
  return result.text
}

/** Compile a single fragment with the sample vocabulary and fail with full diagnostics. */
export function compiled(text: string, env: BindEnvironment = testEnvironment()): IRProgram {
  const result = compile({ files: [{ path: 'test.hoshi', text }], env })
  expect(result.problems).toEqual([])
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
  expect(result.program).toBeDefined()
  if (!result.program) throw new Error('Expected a compiled program')
  return result.program
}
export function firstNode(program: IRProgram, label = 'start'): IRNode {
  const node = program.labels[label]?.body[0]
  expect(node).toBeDefined()
  if (!node) throw new Error(`Expected a node in ${label}`)
  return node
}
export function semanticIR(program: IRProgram): unknown {
  return JSON.parse(
    JSON.stringify(program, (key, value: unknown) =>
      key === 'id' || key === 'src' ? undefined : value,
    ),
  )
}

/** Apply only returned deltas, preserving unchanged and orphan locks for the next run. */
export function applyLocks(
  previous: import('./lock/types').LockInput[],
  changes: import('./lock/types').LockUpdate[],
): import('./lock/types').LockInput[] {
  const locks = new Map(previous.map((input) => [input.path, input.text]))
  for (const change of changes) {
    if (change.text === null) locks.delete(change.path)
    else locks.set(change.path, change.text)
  }
  return [...locks]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, text]) => ({ path, text }))
}
export function compiledLocks(
  text: string,
  locks: import('./lock/types').LockInput[] = [],
  gameVersion?: string,
): import('./compile').CompileResult {
  const result = compile({
    files: [{ path: 'test.hoshi', text }],
    env: testEnvironment(),
    locks,
    ...(gameVersion === undefined ? {} : { gameVersion }),
  })
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
  expect(result.program).toBeDefined()
  return result
}
export function lockEntries(
  locks: import('./lock/types').LockInput[],
): import('./lock/types').LockEntry[] {
  return locks.flatMap((input) =>
    Object.values((JSON.parse(input.text) as import('./lock/types').LockFile).labels).flat(),
  )
}

/** Shared parser/formatter corpus and deterministic source mutator. */
export function* mutatedSources(seed: number, count: number): Generator<string> {
  const random = randomGenerator(seed)
  const integer = (max: number): number => Math.floor(random() * max)
  const garbage = [
    '{',
    '[',
    '(',
    '"',
    '@',
    '$',
    '#',
    '-',
    '\t',
    '　',
    '\u0000',
    '\uD800',
    '\uDC00',
    '\r',
    '\n',
    '＠',
    '\\',
    '😀',
  ]
  const corpus = [
    ...fixtures.map((fixture) => fixture.text),
    '@if x\n// note\n    -> a',
    '@choice\n    - a\n  // note\n    @on timeout\n        -> a',
    '@a\n    text\n// outer\n\n    // inner\n@end',
    'hina:\r\n// note\r\n    \\// text\r\n    // end',
    '@cmd\n    // end',
    'hina: 那个……\n$ give("灯泡")\n@set give("灯泡")',
    '@for item in items\n    @room.hotspot door with fade(1s)',
    'text {@room.hotspot door}\n@core.match x\n    - text',
    '@match x\n    - "a // b" [once] // note\n    - 3\n    - *',
    ...['#', '-', ',', '('].map((mark) => `# start\n@choice\n    - 第{b}${mark}{/b}名\n`),
  ]
  for (let iteration = 0; iteration < count; iteration++) {
    let text = corpus[iteration % corpus.length] ?? ''
    for (let mutation = 0, count = 1 + integer(12); mutation < count; mutation++) {
      const offset = integer(text.length + 1)
      const inserted = garbage[integer(garbage.length)] ?? '{'
      switch (integer(6)) {
        case 0:
          text = text.slice(0, offset) + text.slice(offset + 1 + integer(20))
          break
        case 1:
          text = text.slice(0, offset) + inserted + text.slice(offset)
          break
        case 2:
          text = text.slice(0, offset) + inserted + text.slice(offset + 1)
          break
        default: {
          const lines = text.split('\n')
          const line = integer(lines.length)
          const action = integer(3)
          if (action === 0) lines.splice(line, 1)
          else if (action === 1)
            lines.splice(line, 0, inserted + (lines[integer(lines.length)] ?? ''))
          else lines[line] = inserted.repeat(1 + integer(12))
          text = lines.join('\n')
        }
      }
    }
    yield text
  }
}
