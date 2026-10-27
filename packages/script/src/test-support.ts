/// <reference types="node" />
/** Shared fixtures and assertion helpers; no sample source is copied into the package. */
import { readdirSync, readFileSync } from 'node:fs'
import { expect } from 'vitest'
import type { BindEnvironment } from './bind/registry'
import { compile } from './compile'
import {
  LineIndex,
  type ParseResult,
  parse,
  print,
  type SyntaxElement,
  type SyntaxKind,
  SyntaxNode,
} from './index'
import type { IRNode, IRProgram } from './ir/types'
import { testEnvironment } from './test-environment'

const fixtureRoot = new URL('../../../docs/syntax-stress-test/', import.meta.url)
export const fixtures: { name: string; text: string }[] = readdirSync(fixtureRoot, {
  recursive: true,
})
  .map(String)
  .filter((path) => path.endsWith('.hoshi'))
  .sort()
  .map((path) => ({
    name: path.replaceAll('/', '-').replace('.hoshi', ''),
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
