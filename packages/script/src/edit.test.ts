import { expect, it } from 'vitest'
import { applyFixes } from './edit'

it('sorts fixes by original range without mutating the input array and skips overlaps', () => {
  const fixes = [
    { range: { start: 4, end: 6 }, newText: 'C' },
    { range: { start: 0, end: 2 }, newText: 'A' },
    { range: { start: 1, end: 5 }, newText: 'overlap' },
    { range: { start: 2, end: 4 }, newText: 'B' },
  ]
  expect(applyFixes('abcdef!', fixes)).toBe('ABC!')
  expect(fixes[0]?.range.start).toBe(4)
  expect(applyFixes('abc', [])).toBe('abc')
  expect(applyFixes('cmd', [{ range: { start: 0, end: 0 }, newText: '@' }])).toBe('@cmd')
})
