import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parse } from '../parser/parse'
import { fixtures, formatProperties } from '../test-support'
import { fingerprint } from './fingerprint'
import { format, preserveStructure } from './index'

it.each(fixtures)('压测样例逐字节不变：$name', ({ text }) => {
  expect(format(text)).toEqual({ text, diagnostics: [] })
})

it('手写凌乱样例一恢复为原始规范样例，包含 BOM、CRLF 和两类自动修正', () => {
  const messy = readFileSync(
    new URL('./__fixtures__/01-galgame-messy.hoshi', import.meta.url),
    'utf8',
  )
  const sample = fixtures.find((f) => f.name === '01-galgame-main')
  expect(sample).toBeDefined()
  expect(format(messy)).toEqual({ text: sample?.text, diagnostics: [] })
  formatProperties(messy)
})

it.each([
  ['行尾空白', '@cmd   \ntext   \n', '@cmd\ntext\n'],
  ['行尾注释前的间距和注释文字不变', '@cmd    a\t   // keep   \n', '@cmd a\t   // keep   \n'],
  [
    '行首符号',
    '#start\n##local\n$x+=1\n->end\n@choice\n  -   A\n',
    '# start\n## local\n$ x += 1\n-> end\n@choice\n    - A\n',
  ],
  [
    '未知插件参数和介词',
    '@unknown.plugin   a   b    with   fade( 1s )\n',
    '@unknown.plugin a b with fade(1s)\n',
  ],
  ['修饰符两端和表达式间距', '@cmd   [ if  x>1 ]   [ once ]\n', '@cmd [if x > 1] [once]\n'],
  [
    '状态属性等号间距',
    '@state\n  x=1\n@persistent\n  y  =  2\n',
    '@state\n    x = 1\n@persistent\n    y = 2\n',
  ],
  [
    '普通属性等号间距按直接所有者',
    '@state\n  @unknown\n    x = 1\n',
    '@state\n    @unknown\n        x=1\n',
  ],
  ['for 各成分', '@for   x   in   ([ 1,  2 ])\n', '@for x in ([1, 2])\n'],
  ['赋值二元和三元', '$ x= a+2>3?4:5\n', '$ x = a + 2 > 3 ? 4 : 5\n'],
  ['一元 not 规范宽度', '$x=not   a\n', '$ x = not a\n'],
  ['一元负号保留原有分隔', '$x=-   1\n$y=-1\n', '$ x = - 1\n$ y = -1\n'],
  ['一元叹号保留原有分隔', '$x=!   a\n$y=!a\n', '$ x = ! a\n$ y = !a\n'],
  ['表达式各类括号', '$x=( f ( 1,  2 )[ 0 ] )\n', '$ x = (f(1, 2)[0])\n'],
  [
    '值列表调用和表达式括号',
    '@cmd [ 1,2 ] fade( 1s ) $( a+1 )\n',
    '@cmd [1,2] fade(1s) $(a + 1)\n',
  ],
  ['标签参数括号', '# f ( a,  b )\n', '# f(a, b)\n'],
  ['对象及空对象', '$x={a :1,b:  2}\n$y={  }\n', '$ x = { a: 1,b: 2 }\n$ y = {}\n'],
  [
    '逗号分组只规范宽度',
    '@cmd polygon(120 ,200,   260 ,190)\n',
    '@cmd polygon(120,200, 260,190)\n',
  ],
  [
    '说话人属性显示名动作及冒号',
    'hina.smile   as   "Name"   ~jump :   text\n',
    'hina.smile as "Name" ~jump: text\n',
  ],
  ['全角冒号后无空白', 'hina：   中文\n', 'hina：中文\n'],
  ['文本中的逗号不是列表标点', 'hina:   ,\n', 'hina: ,\n'],
  [
    '说话人块行尾及局部前缀',
    'hina:   \n  .blush   ~jump    text\n',
    'hina:\n    .blush ~jump text\n',
  ],
  [
    '文内标签插值动作指令',
    '文{w= 0.5}字{$ a+1}{~nod( )}{@flash   red   0.1s}\n',
    '文{w=0.5}字{$a + 1}{~nod()}{@flash red 0.1s}\n',
  ],
  [
    '文本字符串及字符串内标签不变',
    '@cmd   " a  {$ x+1}  "\ntext  text\n',
    '@cmd " a  {$ x+1}  "\ntext  text\n',
  ],
  ['块提前打开的注释', '@if x\n// first\n  -> a\n', '@if x\n    // first\n    -> a\n'],
  [
    '列二注释跟随后续块代码',
    '@choice\n    - A\n        -> x\n  // between\n    @on timeout\n        -> y\n',
    '@choice\n    - A\n        -> x\n    // between\n    @on timeout\n        -> y\n',
  ],
  ['顶层最多两空行', '\n\n@a\n\n\n\n\n@b\n\n\n', '@a\n\n\n@b\n'],
  ['块首空行移除块内最多一空行且无缩进', '@a\n\n\n  @b\n  \n\n\n  @c\n', '@a\n    @b\n\n    @c\n'],
  ['LF 去 BOM 与结尾换行', '\ufeff@a\r\n@b\r@c', '@a\n@b\n@c\n'],
  ['空文件保持空', '', ''],
  ['仅空白归为空文件', '\ufeff \r\n\t\r\n', ''],
  ['HS1001 HS1002 先修复再格式化', '＠a\n\t@b\n　　@c\n', '@a\n    @b\n    @c\n'],
] as const)('格式化规则：%s', (_name, input, output) => {
  expect(format(input)).toEqual({ text: output, diagnostics: [] })
  formatProperties(input)
})

it.each([
  [
    '右移',
    '@raw\n  ```\n  hello  \n\n  world\n  ```\n',
    '@raw\n    ```\n    hello  \n\n    world\n    ```\n',
  ],
  [
    '左移',
    '@raw\n        ```\n          hello  \n\n        world\n        ```\n',
    '@raw\n    ```\n      hello  \n\n    world\n    ```\n',
  ],
  [
    '纯空白内容行保持原样',
    '@raw\n  ```\n  hello\n \n  world\n  ```\n',
    '@raw\n    ```\n    hello\n \n    world\n    ```\n',
  ],
  [
    '原始块换行规范',
    '@raw\r\n    ```\r\n    hello\r\n    ```\r\n',
    '@raw\n    ```\n    hello\n    ```\n',
  ],
] as const)('原始块：%s', (_name, input, output) => {
  expect(format(input)).toEqual({ text: output, diagnostics: [] })
  formatProperties(input)
})

it('未闭合字符串行保留行尾空格，缩进及其他行仍格式化', () => {
  const input = '@cmd\n  @say "broken   \n  @other   arg   \n'
  const result = format(input)
  expect(result.text).toBe('@cmd\n    @say "broken   \n    @other arg\n')
  expect(result.diagnostics.map((d) => d.code)).toEqual(['HS1009'])
  formatProperties(input)
})
it.each([
  ['HS1003', '@a\n        @b\n    @c   \n'],
  ['HS1004', 'text\n  @a   \n'],
  ['HS1005', '@a\n  # nested\n'],
  ['HS1006', '@raw\n  ```\n  hello\n'],
] as const)('出现 %s 时整个文件的缩进冻结', (code, input) => {
  const result = format(input)
  expect(result.diagnostics.map((d) => d.code)).toContain(code)
  expect(result.text.split('\n').map((s) => /^ */.exec(s)?.[0])).toEqual(
    input.split('\n').map((s) => /^ */.exec(s)?.[0]),
  )
  formatProperties(input)
})
it('未闭合原始块不进行列平移，内容不足时保留原列', () => {
  const input = '@raw\n        ```\n  not-enough\n@end\n'
  const result = format(input)
  expect(result.text).toBe(input)
  expect(result.diagnostics.map((d) => d.code)).toContain('HS1006')
})
it('原始内容使用 Tab 达到围栏列时，ASCII 空格不足则整个原始块回退原列', () => {
  const input = '@raw\n        ```\n\t\tx\n        ```\n'
  expect(format(input)).toEqual({ text: input, diagnostics: [] })
  formatProperties(input)
})
it('formatter 不应用 HS4104 修正', () => {
  const input = '@shape rect(840，620)  \n@other   arg\n'
  expect(format(input).text).toBe('@shape rect(840，620)  \n@other arg\n')
})
it('结构指纹保留节点与 token 差异，忽略 trivia 和原始块列平移', () => {
  expect(fingerprint(parse('@cmd - 1').root)).not.toBe(fingerprint(parse('@cmd -1').root))
  expect(fingerprint(parse('\ufeff\n@a   x\r\n').root)).toBe(fingerprint(parse('@a x\n').root))
  expect(fingerprint(parse('@raw\n  ```\n  x\n  ```').root)).toBe(
    fingerprint(parse('@raw\n    ```\n    x\n    ```\n').root),
  )
})
it('HS4001 直接比较不同树，返回原文和首字符错误而没有测试钩子', () => {
  const input = '@a'
  expect(preserveStructure(input, parse(input).root, parse('@b'))).toEqual({
    text: input,
    diagnostics: [
      expect.objectContaining({ code: 'HS4001', severity: 'error', range: { start: 0, end: 1 } }),
    ],
  })
  expect(preserveStructure('', parse('').root, parse('@b'))?.diagnostics[0]?.range).toEqual({
    start: 0,
    end: 0,
  })
})
