import { expect, it } from 'vitest'
import { applyFixes } from './edit'

it('修正按原始区间排序，不修改输入数组，重叠修正跳过', () => {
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
