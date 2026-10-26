/// <reference types="node" />
/** Shared fixtures and assertion helpers; no sample source is copied into the package. */
import { readdirSync, readFileSync } from 'node:fs'
import { expect } from 'vitest'
import {
  LineIndex,
  type ParseResult,
  parse,
  print,
  type SyntaxElement,
  type SyntaxKind,
  SyntaxNode,
} from './index'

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
