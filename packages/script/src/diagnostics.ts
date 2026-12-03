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
  /** Statements must be inside a label. */
  StatementOutsideLabel: 'HS2001',
  /** A branch requires a preceding if chain. */
  OrphanBranch: 'HS2002',
  /** Expression strings cannot contain markup. */
  ExpressionString: 'HS2003',
  /** Speaker lines require text or a block. */
  EmptySpeaker: 'HS2004',
  /** Numeric literals must be finite. */
  InvalidLiteral: 'HS2005',
  /** Declarations must precede the first label. */
  DeclarationInsideLabel: 'HS2006',
  /** A structural element is misplaced. */
  InvalidStructure: 'HS2007',
  /** The command name is not registered. */
  UnknownCommand: 'HS2101',
  /** The qualified command plugin is not loaded. */
  PluginMissing: 'HS2102',
  /** A named or preposition argument is unknown. */
  UnknownArgument: 'HS2103',
  /** An argument does not match its declared type. */
  ValueType: 'HS2104',
  /** The modifier name is not registered. */
  UnknownModifier: 'HS2105',
  /** The command does not allow statements in its body. */
  BodyNotAllowed: 'HS2106',
  /** The immediate owner does not match the schema. */
  InvalidOwner: 'HS2107',
  /** The immediate owner does not declare the event. */
  UnknownEvent: 'HS2108',
  /** There is no positional slot for this value. */
  ExcessPositional: 'HS2109',
  /** Multiple plugins provide the same short name. */
  AmbiguousName: 'HS2110',
  /** The property is not declared with prop enabled. */
  UnknownProperty: 'HS2111',
  /** An argument is supplied more than once. */
  DuplicateArgument: 'HS2112',
  /** A required argument was omitted. */
  MissingArgument: 'HS2113',
  /** The schema does not allow this modifier. */
  ModifierNotAllowed: 'HS2115',
  /** A modifier is repeated. */
  DuplicateModifier: 'HS2116',
  /** A modifier has a missing or unexpected expression. */
  ModifierArgument: 'HS2117',
  /** A raw body must contain exactly one fence block. */
  RawBodyRequired: 'HS2118',
  /** The schema does not allow raw text. */
  RawNotAllowed: 'HS2119',
  /** The schema does not declare list items. */
  ItemsNotAllowed: 'HS2120',
  /** A clauses body contains a non-command statement. */
  ClauseContent: 'HS2121',
  /** Event arguments have invalid forms or arity. */
  EventArguments: 'HS2122',
  /** An on command is not a direct event-owner child. */
  OnPlacement: 'HS2123',
  /** Break or continue occurs outside a loop. */
  LoopControl: 'HS2124',
  /** Resolve occurs outside a plugin block. */
  ResolveOwner: 'HS2125',
  /** A flag was not supplied as a bare identifier. */
  FlagForm: 'HS2126',
  /** A result binding is unsupported, repeated, or not an identifier. */
  ResultForm: 'HS2127',
  /** Waiting flags are repeated or conflict. */
  WaitConflict: 'HS2128',
  /** A declaration name is not an identifier. */
  DeclarationName: 'HS2129',
  /** A default is not supplied as a property. */
  DeclarationValue: 'HS2130',
  /** A data declaration uses dynamic values. */
  DataStatic: 'HS2131',
  /** Set lacks its required assignment or call syntax. */
  SetSyntax: 'HS2132',
  /** A wildcard match item is not last. */
  WildcardPosition: 'HS2133',
  /** A plugin id is registered twice. */
  DuplicatePlugin: 'HS2140',
  /** A plugin id must be an identifier and not core. */
  ReservedPlugin: 'HS2141',
  /** A plugin declares a core command name. */
  ReservedCommand: 'HS2142',
  /** A schema declares the reserved as preposition. */
  ReservedPreposition: 'HS2143',
  /** A command alias is invalid or has no unique target. */
  InvalidAlias: 'HS2144',
  /** A function schema declares an invalid effect. */
  FunctionEffectSchema: 'HS2145',
  ArgumentDefaultSchema: 'HS2146',
  CommandWaitsSchema: 'HS2147',
  FunctionBuiltinShadow: 'HS2148',
  /** A global, label, or local is repeated or shadowed. */
  DuplicateName: 'HS2201',
  /** An expression name is outside lexical scope. */
  UnknownName: 'HS2202',
  /** A static label cannot be resolved. */
  UnknownLabel: 'HS2203',
  /** A function is not registered. */
  UnknownFunction: 'HS2204',
  /** The target does not root in writable state. */
  Assignment: 'HS2205',
  /** A declaration default is not constant. */
  Constant: 'HS2206',
  /** A character is not defined. */
  UnknownCharacter: 'HS2207',
  /** A label call has the wrong number of arguments. */
  LabelArity: 'HS2208',
  /** A jump targets a parameterized label. */
  JumpParameterized: 'HS2209',
  /** Jump uses call arguments. */
  JumpArguments: 'HS2210',
  /** A function call uses a member or other non-name callee. */
  MemberCall: 'HS2211',
  /** A function has an invalid argument count. */
  FunctionArity: 'HS2212',
  /** A character does not define an attribute. */
  UnknownAttribute: 'HS2213',
  /** Multiple attributes belong to one group. */
  ConflictingAttribute: 'HS2214',
  /** A motion is not registered or defined by the character. */
  UnknownMotion: 'HS2215',
  /** A transition is not registered. */
  UnknownTransition: 'HS2216',
  /** An asset, play, or screen does not exist. */
  UnknownAsset: 'HS2217',
  /** A write call is not the root of a call statement. */
  WriteFunctionPosition: 'HS2218',
  /** A reactive expression calls a random or write function. */
  ReactiveFunctionEffect: 'HS2219',
  TextFunctionEffect: 'HS2220',
  /** A text tag is not registered. */
  UnknownTag: 'HS2301',
  /** An unknown speaker candidate becomes narration. */
  SpeakerFallback: 'HS2302',
  /** A speaker block has no character or quoted name. */
  SpeakerBlock: 'HS2303',
  /** An inline command requires unsupported structure or a result. */
  InlineCommand: 'HS2304',
  /** A tag is unclosed or closed out of order. */
  TagPairing: 'HS2305',
  /** A text tag argument is missing, forbidden, or has the wrong type. */
  TagArgument: 'HS2306',
  /** An outside-call label can reach its end. */
  LabelFallthrough: 'HS2401',
  /** Progress-changing code reachable from the title VM. */
  TitleProgress: 'HS2402',
  /** A lock cannot be read safely. */
  LockUnreadable: 'HS3001',
  /** Conflict sides were merged before migration. */
  LockConflict: 'HS3002',
  /** A duplicate identity was discarded. */
  LockDuplicateId: 'HS3003',
  /** More than one lock contains the same label. */
  LockDuplicateLabel: 'HS3004',
  /** Identity needs an author's explicit resolution. */
  AmbiguousIdentity: 'HS3101',
  /** A missing label may have been renamed. */
  PossibleLabelRename: 'HS3102',
  /** The requested ambiguity resolution is invalid. */
  InvalidResolution: 'HS3103',
  /** Formatting failed the syntax preservation check. */
  FormatStructure: 'HS4001',
  /** Narration would bind as a command after inserting @. */
  MissingCommandPrefix: 'HS4101',
  /** Dialogue inside a speaker block resembles a statement. */
  SpeakerBlockStatement: 'HS4102',
  /** A called label jumps to an outside-call target without resetting. */
  CallFrameJump: 'HS4103',
  /** Error recovery contains full-width code punctuation. */
  OutsideSafeArea: 'HS4105',
  FullWidthCode: 'HS4104',
} as const

/** English messages grouped by stable code; variants retain specific recovery context. */
export const DiagnosticMessages = {
  /** Internal invariant failure, not a source diagnostic. */
  duplicateId: ({ id }: { id: string }): string => `ID migration produced duplicate id: ${id}`,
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
  HS2001: 'Statements must be inside a label; only declarations may precede labels',
  HS2002: 'Branch requires a preceding if chain',
  HS2003: 'Expression strings must be plain; use + for concatenation',
  HS2004: 'Speaker line requires text or a block',
  HS2005: 'Numeric value must be finite',
  HS2006: 'Declarations must be direct file children before the first label',
  HS2007: 'This structure is not allowed in a statement sequence',
  HS2101: ({ name }: { name: string }): string => `Unknown command: ${name}`,
  HS2102: ({ name, plugin }: { name: string; plugin: string }): string =>
    `Cannot bind ${name}: plugin ${plugin} is missing`,
  HS2103: ({ name }: { name: string }): string => `Unknown argument: ${name}`,
  HS2104: ({ expected, values }: { expected: string; values?: readonly string[] }): string =>
    `Expected ${({ plainString: 'a plain string or identifier', attribute: 'an attribute identifier', nonWildcard: 'a value other than *', match: 'a literal or *', shape: 'rect(4 numbers), polygon(at least 3 points), or edge(top|bottom|left|right)', expr: '$(expression)' } as Record<string, string>)[expected] ?? expected}${values ? ` (${values.join(', ')})` : ''}`,
  HS2105: ({ name }: { name: string }): string => `Unknown modifier: ${name}`,
  HS2106: ({ name }: { name: string }): string => `${name} does not accept a statement body`,
  HS2107: ({ name, owners }: { name: string; owners: string[] }): string =>
    `${name} requires immediate owner ${owners.join(', ')}`,
  HS2108: ({ name, owner }: { name: string; owner: string }): string =>
    `${owner} has no event ${name}`,
  HS2109: 'Too many positional arguments',
  HS2110: ({ name, candidates }: { name: string; candidates: string[] }): string =>
    `Ambiguous ${name}: ${candidates.join(', ')}`,
  HS2111: ({ name }: { name: string }): string => `Unknown property: ${name}`,
  HS2112: ({ name }: { name: string }): string => `Duplicate argument: ${name}`,
  HS2113: ({ name }: { name: string }): string => `Missing required argument: ${name}`,
  HS2115: ({ name }: { name: string }): string => `Modifier ${name} is not allowed here`,
  HS2116: ({ name }: { name: string }): string => `Duplicate modifier: ${name}`,
  HS2117: ({ name, expected }: { name: string; expected: 'none' | 'expr' }): string =>
    `Modifier ${name} expects ${expected === 'expr' ? 'an expression' : 'no argument'}`,
  HS2118: 'Raw bodies require exactly one fenced block and no statements or items',
  HS2119: ({ name }: { name: string }): string => `${name} does not accept raw text`,
  HS2120: ({ name }: { name: string }): string => `${name} does not accept items`,
  HS2121: 'Clauses permit only commands, items, and properties',
  HS2122: ({ name, expected }: { name: string; expected: number }): string =>
    `Event ${name} requires ${expected} positional arguments`,
  HS2123: '@on must be a direct body child of an event owner',
  HS2124: ({ name }: { name: string }): string => `${name} requires @for in the same label`,
  HS2125: '@resolve requires a plugin block',
  HS2126: ({ name }: { name: string }): string => `Flag ${name} must be bare`,
  HS2127: 'as requires returns and one local identifier',
  HS2128: 'Duplicate or conflicting wait/nowait flags',
  HS2129: 'Declaration name must be an identifier',
  HS2130: 'Defaults must be declared as property lines',
  HS2131: 'Data declarations require a static name and file',
  HS2132: 'set requires an assignment or call statement',
  HS2133: 'Wildcard match item must be last',
  HS2140: ({ plugin }: { plugin: string }): string => `Duplicate plugin: ${plugin}`,
  HS2141: ({ plugin }: { plugin: string }): string =>
    `Plugin id ${plugin} must be an identifier and not core`,
  HS2142: ({ name }: { name: string }): string => `Core command ${name} is reserved`,
  HS2143: ({ plugin, command, name }: { plugin: string; command: string; name: string }): string =>
    `${plugin}.${command}.${name}: as is reserved for results`,
  HS2144: ({ name, target }: { name: string; target: string }): string =>
    `Invalid command alias ${name} -> ${target}`,
  HS2146: ({ name }: { name: string }): string => `Argument ${name} default must be a JSON value`,
  HS2148: ({ name, plugin }: { name: string; plugin: string }): string =>
    `Plugin function ${plugin}.${name} shadows built-in function ${name}`,
  HS2147: ({ name, field }: { name: string; field: string }): string =>
    `Command ${name} ${field} must be a boolean`,
  HS2220: ({ name, effect }: { name: string; effect: string }): string =>
    `Function ${name} with effect ${effect} is not allowed in text`,
  HS2145: ({ name }: { name: string }): string =>
    `Function ${name} effect must be read, random, or write`,
  HS2201: ({ name }: { name: string }): string => `Duplicate or shadowed name: ${name}`,
  HS2202: ({ name }: { name: string }): string => `Unknown identifier: ${name}`,
  HS2203: ({ name }: { name: string }): string => `Unknown label: ${name}`,
  HS2204: ({ name }: { name: string }): string => `Unknown function: ${name}`,
  HS2205: 'Assignment requires a state or persistent variable',
  HS2206: 'Declaration requires a constant value',
  HS2207: ({ name }: { name: string }): string => `Unknown character: ${name}`,
  HS2208: ({
    name,
    expected,
    actual,
  }: {
    name: string
    expected: number
    actual: number
  }): string => `${name} expects ${expected} arguments, received ${actual}`,
  HS2209: ({ name }: { name: string }): string => `${name} requires parameters; use @call`,
  HS2210: 'Jump does not accept call arguments; use @call',
  HS2211: 'Only registered function names can be called; member calls are not allowed',
  HS2212: ({ name, min, max }: { name: string; min: number; max?: number }): string =>
    `${name} expects ${min}..${max ?? 'many'} arguments`,
  HS2213: ({ name, character }: { name: string; character: string }): string =>
    `Unknown attribute ${name} of ${character}`,
  HS2214: ({ group }: { group: string }): string => `Multiple attributes from group ${group}`,
  HS2215: ({ name }: { name: string }): string => `Unknown motion: ${name}`,
  HS2216: ({ name }: { name: string }): string => `Unknown transition: ${name}`,
  HS2217: ({ name, kind }: { name: string; kind?: string }): string =>
    `Unknown ${kind ? `${kind} ` : ''}asset: ${name} (no assets/${name}.* file)`,
  HS2218: ({ name }: { name: string }): string =>
    `Write function ${name} is only allowed at the root of a call statement`,
  HS2219: ({ name, effect }: { name: string; effect: string }): string =>
    `Function ${name} with effect ${effect} is not allowed in a reactive expression`,
  HS2301: ({ name }: { name: string }): string => `Unknown text tag: ${name}`,
  HS2302: ({ name }: { name: string }): string =>
    `Unknown speaker ${name}; interpreted as narration`,
  HS2303: ({ name }: { name: string }): string =>
    `Speaker block requires a character or quoted name: ${name}`,
  HS2304:
    'Inline commands require inline: true, body none, no result, no wait, and cannot declare globals',
  HS2305: ({ name, closing }: { name: string; closing: boolean }): string =>
    closing ? `Unexpected closing tag: ${name}` : `Unclosed tag: ${name}`,
  HS2306: ({ name, expected }: { name: string; expected?: string }): string =>
    `Invalid argument for tag ${name}${expected ? `; expected ${expected}` : ''}`,
  HS2402: ({ operation }: { operation: string }): string =>
    `Code reachable from _title cannot use ${operation}`,
  HS2401: ({ label }: { label: string }): string =>
    `Execution can reach the end of label ${label} outside a call; leave it with -> or @end`,
  HS3001: ({ reason }: { reason: 'json' | 'shape' | 'id' | 'version' }): string =>
    ({
      json: 'Lock file is not valid JSON',
      shape: 'Lock file has an invalid shape',
      id: 'Lock file contains an invalid ID format',
      version: 'Unsupported lock file version',
    })[reason],
  HS3002: 'Lock file contained merge-conflict markers; merged and rewritten',
  HS3003: ({ id }: { id: string }): string =>
    `Duplicate ID in lock files: ${id}; first occurrence kept`,
  HS3004: ({ label }: { label: string }): string =>
    `Label section occurs in several lock files: ${label}`,
  HS3101: 'Ambiguous identity; a new ID was assigned. Run hoshi ids resolve',
  HS3102: ({ from, to }: { from: string; to: string }): string =>
    `Label ${from} has no source anymore; if renamed to ${to}, add a labelRenames record`,
  HS3103: 'Invalid identity resolution: choose a listed tombstone candidate or confirm a new line',
  HS4001:
    'Formatting would change the syntax tree; the file was left unchanged. Please report this',
  HS4101: ({ name }: { name: string }): string =>
    `This narration is a valid command with @; did you mean @${name}?`,
  HS4102: ({ kind }: { kind: string }): string =>
    `Lines in a speaker block are always dialogue; outside the block this would be ${kind}. Move it out, or escape it with \\ to keep it as dialogue`,
  HS4103: ({ label, target }: { label: string; target: string }): string =>
    `${label} runs inside @call; this jump keeps the call frame, so ${target} returns to the caller when it ends. Add [reset] to leave the call`,
  HS4105: ({ message }: { message: string }): string => message,
  HS4104: ({ chars }: { chars: string }): string =>
    `Full-width punctuation in code: ${chars}; use ASCII`,
} as const

/** Compiler messages accept structured data, never preformatted fragments. */
export type CompilerCode = Extract<keyof typeof DiagnosticMessages, `HS${2 | 3 | 4}${string}`>
export type MessageParameters<K extends CompilerCode> = (typeof DiagnosticMessages)[K] extends (
  params: infer P,
) => string
  ? P
  : Record<string, never>
export function compilerMessage<K extends CompilerCode>(
  code: K,
  params: MessageParameters<K>,
): string {
  const message = DiagnosticMessages[code]
  return typeof message === 'string'
    ? message
    : (message as (params: MessageParameters<K>) => string)(params)
}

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
  readonly severity: 'error' | 'warning' | 'info'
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

/** A diagnostic attributed to its project-relative source file. */
export interface CompileDiagnostic extends Diagnostic {
  readonly file: string
}

/** Shared lower/bind diagnostics, deduplicated by exact source interval and code. */
export class CompileDiagnostics {
  readonly items: CompileDiagnostic[] = []
  private readonly seen = new Set<string>()
  add(diagnostic: CompileDiagnostic): void {
    const key = JSON.stringify([
      diagnostic.file,
      diagnostic.range.start,
      diagnostic.range.end,
      diagnostic.code,
    ])
    if (this.seen.has(key)) return
    this.seen.add(key)
    this.items.push(diagnostic)
  }
  report<K extends CompilerCode>(
    file: string,
    syntax: { readonly range: TextRange },
    code: K,
    params: MessageParameters<K>,
  ): void {
    this.add({
      file,
      range: syntax.range,
      code,
      severity: diagnosticSeverity(code),
      message: compilerMessage(code, params),
    })
  }
}

/** Overrides share one table; every other compiler code is an error. */
const severities = {
  HS2302: 'info',
  HS2401: 'error',
  HS3002: 'warning',
  HS3003: 'warning',
  HS3004: 'warning',
  HS3101: 'warning',
  HS3102: 'info',
  HS4001: 'error',
  HS4101: 'warning',
  HS4102: 'warning',
  HS4103: 'warning',
  HS4104: 'warning',
  HS4105: 'warning',
} as const
export type LintDiagnosticCode = Extract<keyof typeof severities, `HS41${string}`>
export const lintCodes: readonly LintDiagnosticCode[] = Object.keys(severities).filter(
  (code): code is LintDiagnosticCode => code.startsWith('HS41'),
)
export function diagnosticSeverity(code: CompilerCode): Diagnostic['severity'] {
  const table: Partial<Record<CompilerCode, Diagnostic['severity']>> = severities
  return table[code] ?? 'error'
}
