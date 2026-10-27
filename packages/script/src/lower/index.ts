/** CST-only desugaring. No schema or project data participates in this layer. */
import type {
  AstArgument,
  AstCommand,
  AstExpr,
  AstFile,
  AstModifier,
  AstSpeaker,
  AstTextRun,
  AstValue,
} from '../ast/types'
import { type CompileDiagnostic, CompileDiagnostics } from '../diagnostics'
import { blockChildren, child, children, tokens, tokenText } from '../syntax/navigation'
import { dedentRaw } from '../syntax/raw'
import { type SyntaxNode, SyntaxToken } from '../syntax/red'

const declarations = new Set(['state', 'persistent', 'data'])
const trivia = new Set(['CommentLine', 'BlankLine', 'Error'])

class Lowerer {
  readonly diagnostics = new CompileDiagnostics()
  constructor(readonly path: string) {}
  error(
    syntax: SyntaxNode,
    code: 'HS2001' | 'HS2002' | 'HS2003' | 'HS2004' | 'HS2005' | 'HS2006' | 'HS2007',
  ): void {
    this.diagnostics.report(this.path, syntax, code, {})
  }
  number(text: string, syntax: SyntaxNode, scale = 1): number {
    const value = Number(text) * scale
    if (Number.isFinite(value)) return value
    this.error(syntax, 'HS2005')
    return 0
  }
  expr(syntax: SyntaxNode | undefined, owner: SyntaxNode): AstExpr {
    if (!syntax) return { kind: 'error', syntax: owner }
    const nodes = children(syntax)
    const at = (index: number): AstExpr => this.expr(nodes[index], syntax)
    const base = { syntax }
    switch (syntax.kind) {
      case 'ParenthesizedExpression':
        return at(0)
      case 'IdentifierExpression':
        return { ...base, kind: 'identifier', name: tokenText(syntax, 'Identifier') }
      case 'LiteralExpression': {
        const string = child(syntax, 'StringValue')
        if (string) return { ...base, kind: 'literal', value: this.plainString(string) }
        const number = tokenText(syntax, 'Number')
        const keyword = tokenText(syntax, 'Keyword')
        return {
          ...base,
          kind: 'literal',
          value: number
            ? this.number(number, syntax)
            : keyword === 'null'
              ? null
              : keyword === 'true',
        }
      }
      case 'UnaryExpression':
        return {
          ...base,
          kind: 'unary',
          operator: tokenText(syntax, 'Operator') === '-' ? '-' : '!',
          arg: at(0),
        }
      case 'BinaryExpression': {
        const op = tokenText(syntax, 'Operator')
        return {
          ...base,
          kind: 'binary',
          operator: op === 'and' ? '&&' : op === 'or' ? '||' : op,
          left: at(0),
          right: at(1),
        }
      }
      case 'ConditionalExpression':
        // biome-ignore lint/suspicious/noThenProperty: Decoded syntax mirrors the IR conditional fields.
        return { ...base, kind: 'conditional', condition: at(0), then: at(1), else: at(2) }
      case 'MemberExpression':
        return { ...base, kind: 'member', object: at(0), name: tokenText(syntax, 'Identifier') }
      case 'IndexExpression':
        return { ...base, kind: 'index', object: at(0), index: at(1) }
      case 'CallExpression':
        return {
          ...base,
          kind: 'call',
          callee: at(0),
          args: nodes.slice(1).map((n) => this.expr(n, syntax)),
        }
      case 'ArrayExpression':
        return { ...base, kind: 'array', items: nodes.map((n) => this.expr(n, syntax)) }
      case 'ObjectExpression':
        return {
          ...base,
          kind: 'object',
          entries: nodes
            .filter((n) => n.kind === 'ObjectProperty')
            .map((n) => {
              const string = child(n, 'StringValue')
              return {
                syntax: n,
                name: string ? this.plainString(string) : tokenText(n, 'Identifier'),
                value: this.expr(children(n).filter((c) => c !== string)[0], n),
              }
            }),
        }
      default:
        return { ...base, kind: 'error' }
    }
  }
  plainString(syntax: SyntaxNode): string {
    const runs = this.text(syntax)
    for (const run of runs) if (!('text' in run)) this.error(run.syntax, 'HS2003')
    return runs.map((run) => ('text' in run ? run.text : '')).join('')
  }
  value(syntax: SyntaxNode | undefined, owner: SyntaxNode): AstValue {
    if (!syntax) return { kind: 'error', syntax: owner }
    const base = { syntax }
    const nodes = children(syntax)
    switch (syntax.kind) {
      case 'StringValue':
        return { ...base, kind: 'string', runs: this.text(syntax) }
      case 'ExpressionValue':
        return { ...base, kind: 'expression', expression: this.expr(nodes[0], syntax) }
      case 'ListValue':
        return { ...base, kind: 'list', items: nodes.map((n) => this.value(n, syntax)) }
      case 'CallValue':
        return {
          ...base,
          kind: 'call',
          name: tokenText(syntax, 'Identifier') || tokenText(syntax, 'Path'),
          args: nodes.map((n) => this.value(n, syntax)),
        }
      case 'Value': {
        if (nodes[0]) return this.value(nodes[0], syntax)
        const token = tokens(syntax)[0]
        if (!token) return { ...base, kind: 'error' }
        if (token.kind === 'Number')
          return { ...base, kind: 'number', value: this.number(token.text, syntax) }
        if (token.kind === 'Duration') {
          const ms = token.text.endsWith('ms')
          const value = this.number(token.text.slice(0, ms ? -2 : -1), syntax, ms ? 1 : 1000)
          return {
            ...base,
            kind: 'duration',
            value: Math.round(value),
          }
        }
        if (token.kind === 'Color') {
          const hex = token.text.slice(1).toLowerCase()
          return {
            ...base,
            kind: 'color',
            value: `#${hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex}`,
          }
        }
        if (token.text === '*') return { ...base, kind: 'wildcard' }
        return { ...base, kind: 'identifier', name: token.text }
      }
      default:
        return { ...base, kind: 'error' }
    }
  }
  text(syntax: SyntaxNode): AstTextRun[] {
    const runs: AstTextRun[] = []
    const append = (text: string): void => {
      const last = runs.at(-1)
      if (last && 'text' in last) last.text += text
      else if (text) runs.push({ text, syntax })
    }
    let firstEscape = syntax.kind === 'EscapedLine'
    for (const element of syntax.children()) {
      if (element instanceof SyntaxToken) {
        if (element.kind === 'Text') append(element.text)
        else if (element.kind === 'Escape') {
          if (firstEscape) {
            firstEscape = false
            continue
          }
          const escaped = element.text.slice(1)
          append(element.text === '{{' ? '{' : element.text === '}}' ? '}' : escaped)
        }
        continue
      }
      const base = { syntax: element }
      const name = tokenText(element, 'Identifier')
      const nested = children(element)[0]
      switch (element.kind) {
        case 'Interpolation':
          runs.push({ ...base, interpolation: this.expr(nested, element) })
          break
        case 'InlineTag':
          runs.push({ ...base, tag: name, ...(nested ? { arg: this.value(nested, element) } : {}) })
          break
        case 'ClosingTag':
          runs.push({ ...base, close: name })
          break
        case 'InlineAction': {
          const value = this.value(nested, element)
          if (value.kind === 'identifier' || value.kind === 'call')
            runs.push({
              ...base,
              motion: value.name,
              args: value.kind === 'call' ? value.args : [],
            })
          break
        }
        case 'InlineCommand':
          runs.push({ ...base, command: this.command(element, 'inline') })
          break
      }
    }
    return runs
  }
  modifiers(syntax: SyntaxNode): AstModifier[] {
    return children(syntax, 'ModifierGroup').map((n) => ({
      name: tokenText(n, 'Identifier'),
      syntax: n,
      ...(children(n)[0] ? { arg: this.expr(children(n)[0], n) } : {}),
    }))
  }
  arguments(syntax: SyntaxNode): AstArgument[] {
    const args = child(syntax, 'Arguments')
    if (!args) return []
    return children(args)
      .filter((n) => n.kind !== 'Error')
      .map((n) => {
        if (n.kind === 'NamedArgument' || n.kind === 'PrepositionArgument')
          return {
            form: n.kind === 'NamedArgument' ? 'named' : 'preposition',
            name: tokenText(n, n.kind === 'NamedArgument' ? 'Identifier' : 'Keyword'),
            value: this.value(children(n)[0], n),
            syntax: n,
          }
        return { form: 'positional', value: this.value(n, n), syntax: n }
      })
  }
  command(
    syntax: SyntaxNode,
    origin: AstCommand['origin'] = 'command',
    name = tokenText(syntax, 'Identifier') || tokenText(syntax, 'Path'),
  ): AstCommand {
    const command: AstCommand = {
      name,
      args: this.arguments(syntax),
      modifiers: this.modifiers(syntax),
      body: [],
      items: [],
      raw: [],
      branches: [],
      origin,
      syntax,
    }
    if (['if', 'elif', 'match'].includes(name))
      command.special = {
        kind: 'condition',
        condition: this.expr(
          children(syntax).find((n) => n.kind.endsWith('Expression') || n.kind === 'Error'),
          syntax,
        ),
      }
    if (name === 'for') {
      const clause = child(syntax, 'ForClause')
      if (clause)
        command.special = {
          kind: 'for',
          variable: tokenText(clause, 'Identifier'),
          iterable: this.expr(children(clause)[0], clause),
          syntax: clause,
        }
    }
    const assignment = child(syntax, 'Assignment')
    const call = child(syntax, 'CallStatement')
    if (assignment)
      command.special = {
        kind: 'set',
        target: this.expr(children(assignment)[0], assignment),
        operator: tokenText(assignment, 'Operator'),
        value: this.expr(children(assignment)[1], assignment),
      }
    else if (call) command.special = { kind: 'set', value: this.expr(children(call)[0], call) }
    const block = child(syntax, 'Block')
    if (block) {
      let pending: SyntaxNode[] = []
      const flush = (): void => {
        command.body.push(...this.statements(pending))
        pending = []
      }
      for (const n of children(block)) {
        if (['PropertyLine', 'ListItem', 'RawBlock'].includes(n.kind)) flush()
        if (n.kind === 'PropertyLine') {
          const v = children(n)[0]
          command.args.push({
            form: 'property',
            name: tokenText(n, 'Identifier'),
            value:
              name === 'state' || name === 'persistent'
                ? { kind: 'expression', expression: this.expr(v, n), syntax: v ?? n }
                : this.value(v, n),
            syntax: n,
          })
        } else if (n.kind === 'ListItem') {
          const label =
            name === 'match'
              ? this.value(
                  children(n).find((c) => !['ModifierGroup', 'Block'].includes(c.kind)),
                  n,
                )
              : { kind: 'string' as const, runs: this.text(n), syntax: n }
          command.items.push({
            label,
            modifiers: this.modifiers(n),
            body: this.statements(blockChildren(n)),
            syntax: n,
          })
        } else if (n.kind === 'RawBlock') {
          const fence = child(n, 'FenceLine')
          const indent = fence ? (tokens(fence, 'Whitespace')[0]?.text.length ?? 0) : 0
          const text = dedentRaw(
            tokens(n, 'RawText')
              .map((t) => t.text)
              .join(''),
            indent,
          ).replace(/\n+$/, '')
          command.raw.push({
            text,
            info: fence ? tokenText(fence, 'RawText').trim() : '',
            syntax: n,
          })
        } else pending.push(n)
      }
      flush()
    }
    return command
  }
  speaker(prefix: SyntaxNode, block: boolean): AstSpeaker {
    const quoted = child(prefix, 'StringValue')
    const display = child(prefix, 'DisplayName')
    return {
      name: quoted ? this.plainString(quoted) : tokenText(prefix, 'Identifier'),
      quoted: !!quoted,
      attrs: this.attrs(prefix),
      motions: this.motions(prefix),
      ...(display ? { displayName: this.value(child(display, 'StringValue'), display) } : {}),
      prefix,
      block,
    }
  }
  attrs(prefix: SyntaxNode): AstValue[] {
    return children(prefix, 'Attribute').map((n) => ({
      kind: 'identifier',
      name: tokenText(n, 'Identifier'),
      syntax: n,
    }))
  }
  motions(prefix: SyntaxNode): AstValue[] {
    return children(prefix, 'Action').map((n) => this.value(children(n)[0], n))
  }
  say(syntax: SyntaxNode, origin: AstCommand['origin'], speaker?: AstSpeaker): AstCommand {
    const command: AstCommand = {
      name: 'say',
      args: [
        { form: 'positional', value: { kind: 'string', runs: this.text(syntax), syntax }, syntax },
      ],
      modifiers: [],
      body: [],
      items: [],
      raw: [],
      branches: [],
      origin,
      syntax,
    }
    if (speaker) command.special = { kind: 'speaker', candidate: speaker }
    return command
  }
  statements(nodes: SyntaxNode[], top = false): AstCommand[] {
    const commands: AstCommand[] = []
    let chain: AstCommand | undefined
    for (const n of nodes) {
      if (trivia.has(n.kind)) continue
      if (n.kind === 'CommandLine') {
        const command = this.command(n)
        if (declarations.has(command.name) !== top) {
          this.error(n, top ? 'HS2001' : 'HS2006')
          chain = undefined
          continue
        }
        if (command.name === 'elif' || command.name === 'else') {
          if (chain && chain.branches.at(-1)?.name !== 'else') chain.branches.push(command)
          else this.error(n, 'HS2002')
          continue
        }
        commands.push(command)
        chain = command.name === 'if' ? command : undefined
        continue
      }
      chain = undefined
      if (top) {
        this.error(n, 'HS2001')
        continue
      }
      if (n.kind === 'TextLine' || n.kind === 'EscapedLine') {
        const prefix = child(n, 'SpeakerPrefix')
        const command = this.say(
          n,
          prefix ? 'speaker' : n.kind === 'EscapedLine' ? 'escaped' : 'text',
          prefix ? this.speaker(prefix, false) : undefined,
        )
        const value = command.args[0]?.value
        if (prefix && value?.kind === 'string' && !value.runs.length) this.error(prefix, 'HS2004')
        commands.push(command)
      } else if (n.kind === 'SpeakerBlock') {
        const prefix = child(n, 'SpeakerPrefix')
        const block = child(n, 'Block')
        if (!prefix || !block) continue
        const speaker = this.speaker(prefix, true)
        let first = true
        for (const line of children(block, 'BlockLine')) {
          const local = child(line, 'BlockPrefix')
          commands.push(
            this.say(line, 'speakerBlockLine', {
              ...speaker,
              attrs: [...(first ? speaker.attrs : []), ...(local ? this.attrs(local) : [])],
              motions: [...(first ? speaker.motions : []), ...(local ? this.motions(local) : [])],
            }),
          )
          first = false
        }
      } else if (n.kind === 'StateLine') {
        const command = this.command(n, 'state', 'set')
        commands.push(command)
      } else if (n.kind === 'JumpLine') {
        const command = this.command(n, 'jump', 'jump')
        command.args = [
          {
            form: 'positional',
            value: this.value(
              children(n).find((c) => c.kind !== 'ModifierGroup'),
              n,
            ),
            syntax: n,
          },
        ]
        commands.push(command)
      } else if (n.kind === 'ErrorBlock') commands.push(...this.statements(children(n)))
      else this.error(n, 'HS2007')
    }
    return commands
  }
  file(root: SyntaxNode): AstFile {
    const ast: AstFile = {
      path: this.path,
      declarations: this.statements(
        children(root).filter((n) => n.kind !== 'GlobalSection'),
        true,
      ),
      labels: [],
      syntax: root,
    }
    for (const section of children(root, 'GlobalSection')) {
      const header = child(section, 'LabelLine')
      const global = header ? tokenText(header, 'Identifier') : ''
      const sections = [section, ...children(section, 'LocalSection')]
      for (const part of sections) {
        const label = child(part, 'LabelLine')
        if (!label) continue
        const name = tokenText(label, 'Identifier')
        const params = child(label, 'ParameterList')
        ast.labels.push({
          name: part === section ? name : `${global}.${name}`,
          global,
          params: params ? tokens(params, 'Identifier').map((t) => t.text) : [],
          syntax: label,
          body: this.statements(
            children(part).filter((n) => n.kind !== 'LocalSection' && n.kind !== 'LabelLine'),
          ),
        })
      }
    }
    return ast
  }
}

export function lower(file: { path: string; root: SyntaxNode }): {
  ast: AstFile
  diagnostics: CompileDiagnostic[]
} {
  const lowerer = new Lowerer(file.path)
  const ast = lowerer.file(file.root)
  return { ast, diagnostics: lowerer.diagnostics.items }
}

/** Lower a standalone command header without file-placement diagnostics. */
export function lowerCommand(syntax: SyntaxNode): {
  command: AstCommand
  diagnostics: CompileDiagnostic[]
} {
  const lowerer = new Lowerer('')
  const command = lowerer.command(syntax)
  return { command, diagnostics: lowerer.diagnostics.items }
}
