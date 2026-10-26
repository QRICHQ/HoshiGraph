/** Stress fixtures, immutable snapshots, CRLF/BOM, and tight CST ranges. */
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { debugDump, parse, print, type SyntaxKind, SyntaxNode } from './index'
import { clean, descendants, fixtures } from './test-support'

describe('文档夹具与 C4', () => {
  it('覆盖四个目录的全部五个文件', () => {
    expect(fixtures).toHaveLength(5)
  })
  for (const fixture of fixtures) {
    it(fixture.name, async () => {
      const root = clean(fixture.text)
      expect(debugDump(parse(fixture.text).root)).toBe(debugDump(root))
      await expect(debugDump(root)).toMatchFileSnapshot(
        fileURLToPath(new URL(`./__snapshots__/${fixture.name}.cst.txt`, import.meta.url)),
      )
    })
    it(`${fixture.name}：所有非行级节点区间紧凑`, () => {
      const root = clean(fixture.text)
      const lineKinds = new Set<SyntaxKind>([
        'LabelLine',
        'CommandLine',
        'StateLine',
        'JumpLine',
        'ListItem',
        'TextLine',
        'EscapedLine',
        'PropertyLine',
        'CommentLine',
        'BlankLine',
        'SpeakerBlock',
        'BlockLine',
        'FenceLine',
      ])
      for (const current of descendants(root)) {
        if (!(current instanceof SyntaxNode) || lineKinds.has(current.kind)) continue
        const children = current.children()
        for (const edge of [children[0], children.at(-1)]) {
          expect(['Whitespace', 'Newline'], `${current.kind}@${current.offset}`).not.toContain(
            edge?.kind,
          )
        }
      }
    })
    it(`${fixture.name}：CRLF 与 BOM`, () => {
      const text = `\uFEFF${fixture.text.replaceAll('\n', '\r\n')}`
      const root = clean(text)
      expect(root.children()[0]?.kind).toBe('Bom')
      for (const newline of descendants(root, 'Newline')) {
        expect(print(newline)).toBe('\r\n')
      }
    })
  }
})
