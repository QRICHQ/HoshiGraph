/** Diagnostic codes, source ranges, and per-parse emission ownership. */
import type { TextRange } from './syntax/kinds'
import { LineIndex } from './syntax/line-index'

/** Stable syntax diagnostic codes whose meaning does not depend on plugins. */
export const DiagnosticCode = {
  /** A full-width command, state, label, or list/jump prefix needs replacement. */
  FullWidth: 'HS1001',
  /** Indentation contains Tab or U+3000 instead of ordinary spaces. */
  IndentCharacter: 'HS1002',
  /** A dedent misses the stack or indentation violates the inferred width. */
  InconsistentIndent: 'HS1003',
  /** A deeper line has no owner that permits a block body. */
  UnexpectedIndent: 'HS1004',
  /** A label occurs inside an indentation block. */
  NestedLabel: 'HS1005',
  /** A raw fence reaches dedent or EOF without its closing fence. */
  UnclosedFence: 'HS1006',
  /** A raw fence occurs outside a command body. */
  UnexpectedFence: 'HS1007',
  /** A required name, value, operand, or delimiter is missing or invalid. */
  ExpectedSyntax: 'HS1008',
  /** A double-quoted string reaches the physical line boundary. */
  UnclosedString: 'HS1009',
  /** An inline opening brace has no matching closing brace. */
  UnclosedTag: 'HS1010',
  /** Unparsed line content or a forbidden single-quoted value remains. */
  UnexpectedSyntax: 'HS1011',
  /** Inline parsing reaches the 128-level recovery limit. */
  NestingLimit: 'HS1012',
  /** A local label precedes any global section. */
  OrphanLocalSection: 'HS1013',
  /** An unparenthesized binary chain mixes nullish and logical operators. */
  MixedCoalescing: 'HS1014',
} as const

/** English messages grouped by stable code; variants retain specific recovery context. */
export const DiagnosticMessages = {
  HS1001: 'Use ASCII punctuation at the start of a line',
  HS1002: 'Indentation must use spaces',
  HS1003: {
    dedent: 'Inconsistent indentation; recovered to the nearest shallower level',
    width: 'Indentation does not match the inferred width',
  },
  HS1004: 'Unexpected indentation',
  HS1005: 'Labels are not allowed in indented blocks',
  HS1006: 'Unterminated raw text fence',
  HS1007: 'Raw text fences require a command body',
  HS1008: {
    value: 'Expected an argument value',
    namedArgumentSpacing: 'No spaces are allowed around = in named arguments',
    actionName: 'Expected an action name',
    modifierName: 'Expected a modifier name',
    labelName: 'Expected a label name',
    labelParameter: 'Expected an identifier for a label parameter',
    commandName: 'Expected a command name',
    commandSpacing: 'Expected whitespace between the command name and arguments',
    loopVariable: 'Expected a loop variable after for',
    loopIn: 'Expected in after the loop variable',
    jumpTarget: 'Expected a label reference or expression as the jump target',
    memberName: 'Expected a member name',
    propertyName: 'Expected an object property name',
    expression: 'Expected an expression',
    assignmentTarget: 'Assignment requires a writable reference',
    stateStatement: 'Expected an assignment or call',
    inlineCommandName: 'Expected an inline command name',
    inlineTagName: 'Expected an inline tag name',
    token: (text: string): string => `Expected "${text}"`,
  },
  HS1009: 'Unterminated string',
  HS1010: 'Unterminated inline tag',
  HS1011: {
    singleQuote: 'Strings must use double quotes',
    trailingContent: 'Unexpected trailing content',
  },
  HS1012: 'Syntax nesting limit exceeded',
  HS1013: 'Local labels require a preceding global section',
  HS1014: 'Use parentheses when mixing ?? with logical operators',
} as const

/** A source edit that can be applied without reparsing its replacement text. */
export interface DiagnosticFix {
  /** Original-source interval replaced by this edit. */
  readonly range: TextRange
  /** Replacement text; offsets always refer to the original source. */
  readonly newText: string
}

/** A syntax-only diagnostic with ranges in original-source UTF-16 offsets. */
export interface Diagnostic {
  /** Stable machine-readable syntax diagnostic code. */
  readonly code: string
  /** Diagnostic importance, independent of the consuming editor. */
  readonly severity: 'error' | 'warning'
  /** User-facing English explanation; stable codes identify messages for localization. */
  readonly message: string
  /** Nonempty original-source range unless the complete source is empty. */
  readonly range: TextRange
  /** Optional single edit correcting all occurrences of this issue on the line. */
  readonly fix?: DiagnosticFix
}

/** Per-parse diagnostic ownership, including speculative checkpoints. */
export class DiagnosticSink {
  readonly items: Diagnostic[] = []
  private readonly index: LineIndex
  private readonly seen: Set<string> = new Set()
  constructor(private readonly source: string) {
    this.index = new LineIndex(source)
  }

  /** Independent recovery paths may encounter the same missing syntax on a line. */
  report(code: string, message: string, start: number, end: number, newText?: string): void {
    if (start === end && this.source.length) {
      start = Math.min(start, this.source.length - 1)
      end = start + 1
    }
    const key = `${this.index.positionAt(start).line}:${code}`
    if (this.seen.has(key)) return
    this.seen.add(key)
    const range = { start, end }
    this.items.push({
      code,
      severity: 'error',
      message,
      range,
      ...(newText === undefined ? {} : { fix: { range, newText } }),
    })
  }

  /** Roll back only diagnostics produced by an unsuccessful speculative parse. */
  restore(checkpoint: number): void {
    for (const diagnostic of this.items.splice(checkpoint)) {
      this.seen.delete(`${this.index.positionAt(diagnostic.range.start).line}:${diagnostic.code}`)
    }
  }
}
