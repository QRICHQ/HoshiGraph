import { expect, it } from 'vitest'
import { formatProperties } from '../test-support'
import { format } from './index'

it('错误列表项和空白行恢复仍保留自动修正后的结构', () => {
  const input = '＠a\n  -    \n'
  expect(format(input)).toEqual({ text: '@a\n    - \n', diagnostics: [] })
  formatProperties(input)
})

it('段落边界注释重新归属时仍满足 F3 与 F2', () => {
  const input = '＃ a\n // note\n# b\n'
  expect(format(input)).toEqual({ text: '# a\n// note\n# b\n', diagnostics: [] })
  formatProperties(input)
})

it.each(['第{b}#{/b}名', '{b}-{/b}x', '{b},{/b}', '{b}({/b}'])(
  '列表项的标点文字不能套用语法符号空白规则：%s',
  (content) => {
    const input = `@choice\n    - ${content}\n`
    expect(format(input)).toEqual({ text: input, diagnostics: [] })
    formatProperties(input)
  },
)
