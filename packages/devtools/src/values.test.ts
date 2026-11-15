import { expect, it } from 'vitest'
import { formatValue, kindOf, PRESET_NAME, parseValue } from './values'

it('picks the editor from the declared default, then the current value', () => {
  expect(kindOf(0, 'x')).toBe('number')
  expect(kindOf(false, undefined)).toBe('bool')
  expect(kindOf(null, 'Alice')).toBe('string')
  expect(kindOf(null, null)).toBe('json')
  expect(kindOf(['a'], ['a'])).toBe('json')
  expect(kindOf(undefined, 3)).toBe('number')
})

it('round-trips edited text to JSON values', () => {
  expect(parseValue('number', formatValue('number', 3.5))).toEqual({ ok: true, value: 3.5 })
  expect(parseValue('number', '')).toMatchObject({ ok: false })
  expect(parseValue('number', 'abc')).toMatchObject({ ok: false })
  expect(parseValue('bool', 'true')).toEqual({ ok: true, value: true })
  expect(parseValue('string', '')).toEqual({ ok: true, value: '' })
  expect(parseValue('json', formatValue('json', { items: ['铜钥匙'] }))).toEqual({
    ok: true,
    value: { items: ['铜钥匙'] },
  })
  expect(parseValue('json', '{')).toMatchObject({ ok: false })
})

it('accepts the same preset names as the dev server', () => {
  expect(PRESET_NAME.test('ch3-good_route')).toBe(true)
  expect(PRESET_NAME.test('../x')).toBe(false)
  expect(PRESET_NAME.test('好感')).toBe(false)
})
