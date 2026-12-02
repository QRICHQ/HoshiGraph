/** Stress fixtures, immutable snapshots, CRLF/BOM, and tight CST ranges. */
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { debugDump, parse, print, type SyntaxKind, SyntaxNode } from './index'
import { clean, descendants, fixtures } from './test-support'

describe('script fixture parsing and source preservation', () => {
  it('covers all five files in the four directories', () => {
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
    it(`keeps non-line node ranges tight in ${fixture.name}`, () => {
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
    it(`preserves CRLF and BOM in ${fixture.name}`, () => {
      const text = `\uFEFF${fixture.text.replaceAll('\n', '\r\n')}`
      const root = clean(text)
      expect(root.children()[0]?.kind).toBe('Bom')
      for (const newline of descendants(root, 'Newline')) {
        expect(print(newline)).toBe('\r\n')
      }
    })
  }
})
