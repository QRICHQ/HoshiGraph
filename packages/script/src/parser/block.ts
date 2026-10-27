/**
 * Assemble physical lines with an indentation stack. A deeper line opens a block
 * on the preceding statement; dedents pop frames and inconsistent dedents recover
 * to the nearest shallower frame. Invalid owners retain their body in ErrorBlock.
 * Blank lines follow the next nonblank line, while comments select the innermost
 * eligible open block. Section-level comments directly above a label, together with
 * their preceding blanks, move into that section. Trailing blanks stay at section level.
 * Global labels create SourceFile sections; local labels nest under the current
 * global section. Raw fences bypass syntax parsing until a matching close or dedent.
 */
import { DiagnosticCode, DiagnosticMessages, type DiagnosticSink } from '../diagnostics'
import { type GreenElement, type GreenNode, node, token } from '../syntax/green'
import type { SyntaxKind } from '../syntax/kinds'
import { type LineContext, type ParsedLine, parseLine } from './line'
import { CLOSING_FENCE } from './patterns'
import { checkIndent, type ScannedLine, scanLines } from './scanner'

interface Builder {
  readonly building: true
  kind: SyntaxKind
  children: (Builder | GreenElement)[]
}
interface Frame {
  column: number
  block: Builder
  context: LineContext
  last?: { builder: Builder; parsed: ParsedLine }
}

/** Freeze iteratively so deeply indented files cannot exhaust the JS call stack. */
function freezeTree(root: Builder): GreenNode {
  const stack: { builder: Builder; visited: boolean }[] = [{ builder: root, visited: false }]
  const built = new Map<Builder, GreenNode>()
  while (stack.length) {
    const entry = stack.pop()
    if (!entry) break
    if (entry.visited) {
      const children = entry.builder.children.map((child) =>
        'building' in child ? (built.get(child) ?? node('Error', [])) : child,
      )
      built.set(entry.builder, node(entry.builder.kind, children))
    } else {
      stack.push({ ...entry, visited: true })
      for (let i = entry.builder.children.length - 1; i >= 0; i--) {
        const child = entry.builder.children[i]
        if (child && 'building' in child) stack.push({ builder: child, visited: false })
      }
    }
  }
  return built.get(root) ?? node('SourceFile', [])
}

function fenceLine(line: ScannedLine): GreenNode {
  return node('FenceLine', [
    ...(line.indent ? [token('Whitespace', line.indent)] : []),
    token('Punctuation', '```'),
    ...(line.body.length > 3 ? [token('RawText', line.body.slice(3))] : []),
    ...(line.newline ? [token('Newline', line.newline)] : []),
  ])
}

/** Recover fences at dedent; contents bypass line classification and syntax diagnostics. */
function rawBlock(
  lines: ScannedLine[],
  start: number,
  diagnostics: DiagnosticSink,
): { green: GreenNode; next: number } {
  const first = lines[start]
  if (!first) return { green: node('RawBlock', []), next: start + 1 }
  const children: GreenElement[] = [fenceLine(first)]
  let next = start + 1
  let closed = false
  while (next < lines.length) {
    const line = lines[next]
    if (!line) break
    if (line.column === first.column && CLOSING_FENCE.test(line.body)) {
      checkIndent(line, diagnostics)
      children.push(fenceLine(line))
      next++
      closed = true
      break
    }
    if (line.body && line.column < first.column) break
    children.push(token('RawText', line.indent + line.body + line.newline))
    next++
  }
  if (!closed)
    diagnostics.report(
      DiagnosticCode.UnclosedFence,
      DiagnosticMessages[DiagnosticCode.UnclosedFence],
      first.start + first.indent.length,
      first.start + first.indent.length + 3,
    )
  return { green: node('RawBlock', children), next }
}

/** Build block and section structure using only source text and the diagnostic sink. */
export function parseBlocks(text: string, diagnostics: DiagnosticSink): GreenNode {
  const lines = scanLines(text)
  const root: Builder = { building: true, kind: 'SourceFile', children: [] }
  if (text.charCodeAt(0) === 0xfeff) root.children.push(token('Bom', '\uFEFF'))
  let global: Builder | undefined
  let local: Builder | undefined
  const base: Frame = { column: 0, block: root, context: {} }
  const frames: Frame[] = [base]
  let width = 0
  // Resolve trivia lookahead once, including runs of comments and blanks.
  const blankTargets: number[] = []
  const codeTargets: number[] = []
  let followingIndex = lines.length
  let followingCode = lines.length
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i]?.body) followingIndex = i
    if (lines[i]?.body && !lines[i]?.body.startsWith('//')) followingCode = i
    blankTargets[i] = followingIndex
    codeTargets[i] = followingCode
  }
  let positionedTarget = -1
  let inconsistentTarget = -1
  let triviaDepth = Number.POSITIVE_INFINITY
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line) continue
    checkIndent(line, diagnostics)
    const blank = !line.body
    const targetIndex = blank ? (blankTargets[i] ?? lines.length) : i
    const next = lines[targetIndex]
    const comment = next?.body.startsWith('//') ?? false
    const codeIndex = comment ? (codeTargets[targetIndex] ?? lines.length) : targetIndex
    const target = lines[codeIndex]
    const column = target?.column ?? 0
    let frame = frames.at(-1) ?? base
    // Only code determines stack transitions; comments may anticipate a new block.
    if (target && positionedTarget !== codeIndex && (!comment || column > frame.column)) {
      positionedTarget = codeIndex
      const dedenting = column < frame.column
      while (frames.length > 1 && column < frame.column) {
        frames.pop()
        frame = frames.at(-1) ?? base
      }
      if (dedenting && column !== frame.column) {
        if (target) {
          inconsistentTarget = codeIndex
          diagnostics.report(
            DiagnosticCode.InconsistentIndent,
            DiagnosticMessages[DiagnosticCode.InconsistentIndent].dedent,
            target.start,
            target.start + target.indent.length,
          )
        }
      } else if (column > frame.column) {
        const previous = frame.last
        const allowed = previous?.parsed.canBlock ?? false
        const block: Builder = {
          building: true,
          kind: allowed ? 'Block' : 'ErrorBlock',
          children: [],
        }
        if (previous) {
          previous.builder.children.push(block)
          if (previous.parsed.opensSpeakerBlock) previous.builder.kind = 'SpeakerBlock'
        } else frame.block.children.push(block)
        if (!allowed && target)
          diagnostics.report(
            DiagnosticCode.UnexpectedIndent,
            DiagnosticMessages[DiagnosticCode.UnexpectedIndent],
            target.start,
            target.start + target.indent.length,
          )
        frame = {
          column,
          block,
          context: {
            command: previous?.parsed.command,
            speaker: previous?.parsed.opensSpeakerBlock,
          },
        }
        frames.push(frame)
      }
    }
    if (comment) {
      // A trivia run may move outward, but cannot re-enter an earlier subtree.
      const limit = Math.max(next?.column ?? 0, column)
      let low = 0
      let high = Math.min(frames.length, triviaDepth + 1)
      while (low + 1 < high) {
        const middle = (low + high) >>> 1
        if ((frames[middle]?.column ?? 0) <= limit) low = middle
        else high = middle
      }
      triviaDepth = low
      frame = frames[low] ?? base
    } else if (!target) frame = base
    if (!blank && !comment) triviaDepth = Number.POSITIVE_INFINITY
    if (!blank && !comment && line.column > 0) {
      if (!width) width = line.column
      else if (line.column % width !== 0 && inconsistentTarget !== i)
        diagnostics.report(
          DiagnosticCode.InconsistentIndent,
          DiagnosticMessages[DiagnosticCode.InconsistentIndent].width,
          line.start,
          line.start + line.indent.length,
        )
    }
    if (line.body.startsWith('```') && !frame.context.speaker) {
      if (frame.context.command === undefined)
        diagnostics.report(
          DiagnosticCode.UnexpectedFence,
          DiagnosticMessages[DiagnosticCode.UnexpectedFence],
          line.start + line.indent.length,
          line.start + line.indent.length + 3,
        )
      const raw = rawBlock(lines, i, diagnostics)
      frame.block.children.push(raw.green)
      frame.last = undefined
      i = raw.next - 1
      continue
    }
    const parsed = parseLine(line, frame.context, diagnostics)
    const builder: Builder = {
      building: true,
      kind: parsed.green.kind,
      children: [...parsed.green.children],
    }
    if (parsed.labelLevel && line.column > 0) {
      diagnostics.report(
        DiagnosticCode.NestedLabel,
        DiagnosticMessages[DiagnosticCode.NestedLabel],
        line.start + line.indent.length,
        line.start + line.indent.length + parsed.labelLevel,
      )
    } else if (parsed.labelLevel) {
      // Move adjacent section-level comments regardless of column (D85).
      // Only direct base children qualify; a blank stops comment collection.
      const leading: (Builder | GreenElement)[] = []
      while (true) {
        const last = base.block.children.at(-1)
        if (
          last?.kind !== 'CommentLine' ||
          !('children' in last) ||
          last.children.at(-1)?.kind !== 'Newline'
        )
          break
        base.block.children.pop()
        leading.push(last)
      }
      while (base.block.children.at(-1)?.kind === 'BlankLine') {
        const trivia = base.block.children.pop()
        if (trivia) leading.push(trivia)
      }
      leading.reverse()
      if (parsed.labelLevel === 1) {
        global = { building: true, kind: 'GlobalSection', children: leading }
        root.children.push(global)
        local = undefined
      } else {
        local = { building: true, kind: 'LocalSection', children: leading }
        if (!global) {
          diagnostics.report(
            DiagnosticCode.OrphanLocalSection,
            DiagnosticMessages[DiagnosticCode.OrphanLocalSection],
            line.start,
            line.start + line.indent.length + parsed.labelLevel,
          )
          global = { building: true, kind: 'GlobalSection', children: [] }
          root.children.push(global)
        }
        global.children.push(local)
      }
      base.block = local ?? global ?? root
      base.last = undefined
    }
    frame.block.children.push(builder)
    if (!blank && !comment) frame.last = { builder, parsed }
  }
  return freezeTree(root)
}
