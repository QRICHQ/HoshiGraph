import { validCommandHeader } from '../bind/probe'
import { resetsCall, statements, staticTarget } from '../flow'
import { lowerCommand } from '../lower'
import { parse } from '../parser/parse'
import { LineIndex } from '../syntax/line-index'
import { child, headerRange } from '../syntax/navigation'
import { print } from '../syntax/print'
import { type SyntaxElement, SyntaxNode, SyntaxToken } from '../syntax/red'
import type { LintRule } from './types'

function* elements(root: SyntaxNode): Generator<SyntaxElement> {
  const stack: SyntaxElement[] = [root]
  while (stack.length) {
    const element = stack.pop()
    if (!element) break
    yield element
    if (element instanceof SyntaxNode) stack.push(...[...element.children()].reverse())
  }
}
function firstStatement(root: SyntaxNode): SyntaxNode | undefined {
  for (const element of elements(root))
    if (
      element instanceof SyntaxNode &&
      (element.kind.endsWith('Line') ||
        element.kind === 'ListItem' ||
        element.kind === 'SpeakerBlock' ||
        element.kind === 'RawBlock')
    )
      return element
  return undefined
}
const statementNames: Record<string, string> = {
  CommandLine: 'a command',
  StateLine: 'a state change',
  JumpLine: 'a jump',
  ListItem: 'a list item',
  LabelLine: 'a label',
  RawBlock: 'a raw block',
}

export const rules: readonly LintRule[] = [
  {
    code: 'HS4101',
    kind: 'source',
    check(ctx) {
      for (const file of ctx.files) {
        const source = print(file.root)
        for (const node of elements(file.root)) {
          if (
            !(node instanceof SyntaxNode) ||
            node.kind !== 'TextLine' ||
            child(node, 'SpeakerPrefix')
          )
            continue
          const range = headerRange(node)
          const candidate = parse(`@${source.slice(range.start, range.end)}`)
          if (candidate.diagnostics.length) continue
          const statement = firstStatement(candidate.root)
          if (statement?.kind !== 'CommandLine') continue
          const lowered = lowerCommand(statement)
          if (lowered.diagnostics.length) continue
          let section = node.parent
          while (section && section.kind !== 'GlobalSection') section = section.parent
          const label = section && child(section, 'LabelLine')
          const global = file.ast.labels.find((entry) => entry.syntax === label)?.global ?? ''
          if (!validCommandHeader(lowered.command, ctx.env, ctx.scopes, global)) continue
          ctx.report(
            'HS4101',
            file.path,
            range,
            { name: lowered.command.name },
            { range: { start: range.start, end: range.start }, newText: '@' },
          )
        }
      }
    },
  },
  {
    code: 'HS4102',
    kind: 'source',
    check(ctx) {
      for (const file of ctx.files) {
        const source = print(file.root)
        for (const node of elements(file.root)) {
          if (
            !(node instanceof SyntaxNode) ||
            node.kind !== 'BlockLine' ||
            child(node, 'BlockPrefix')
          )
            continue
          const range = headerRange(node)
          const statement = firstStatement(parse(source.slice(range.start, range.end)).root)
          if (!statement || statement.kind === 'TextLine' || statement.kind === 'EscapedLine')
            continue
          ctx.report('HS4102', file.path, range, {
            kind: statementNames[statement.kind] ?? statement.kind,
          })
        }
      }
    },
  },
  {
    code: 'HS4103',
    kind: 'program',
    check(ctx) {
      for (const label of Object.values(ctx.program.labels)) {
        if (!ctx.flow.inCall.has(label.name)) continue
        for (const node of statements(label.body)) {
          if (node.op !== 'core.jump' || resetsCall(node)) continue
          const target = staticTarget(node)
          if (
            !target ||
            !ctx.flow.outsideCall.has(target) ||
            target.split('.')[0] === label.name.split('.')[0]
          )
            continue
          ctx.report(
            'HS4103',
            ctx.program.files[node.src.f] ?? '',
            { start: node.src.s, end: node.src.e },
            { label: label.name, target },
          )
        }
      }
    },
  },
  {
    code: 'HS4104',
    kind: 'source',
    check(ctx) {
      for (const file of ctx.files) {
        const source = print(file.root)
        const index = new LineIndex(source)
        const flagged = new Map<number, Map<number, string>>()
        for (const element of elements(file.root)) {
          if (!(element instanceof SyntaxToken)) continue
          let recovery = element.kind === 'Unknown'
          let parent = element.parent
          while (!recovery && parent) {
            recovery = parent.kind === 'Error'
            parent = parent.parent
          }
          if (!recovery) continue
          for (let i = 0; i < element.text.length; i++) {
            const char = element.text[i] ?? ''
            const code = char.charCodeAt(0)
            const replacement =
              code >= 0xff01 && code <= 0xff5e
                ? String.fromCharCode(code - 0xfee0)
                : char === '“' || char === '”'
                  ? '"'
                  : char === '、'
                    ? ','
                    : char === '\u3000'
                      ? ' '
                      : undefined
            if (replacement === undefined) continue
            const offset = element.offset + i
            const line = index.positionAt(offset).line
            const chars = flagged.get(line) ?? new Map<number, string>()
            chars.set(offset, replacement)
            flagged.set(line, chars)
          }
        }
        for (const chars of flagged.values()) {
          const offsets = [...chars.keys()].sort((a, b) => a - b)
          const start = offsets[0] ?? 0
          const end = (offsets.at(-1) ?? start) + 1
          let replacement = ''
          for (let offset = start; offset < end; offset++)
            replacement += chars.get(offset) ?? source[offset]
          ctx.report(
            'HS4104',
            file.path,
            { start, end },
            { chars: [...new Set(offsets.map((offset) => source[offset]))].join(' ') },
            { range: { start, end }, newText: replacement },
          )
        }
      }
    },
  },
]
