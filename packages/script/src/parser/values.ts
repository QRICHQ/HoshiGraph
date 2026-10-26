/** Generic command values and argument shapes, independent of binding. */
import { DiagnosticCode, DiagnosticMessages } from '../diagnostics'
import type { GreenElement, GreenNode } from '../syntax/green'
import type { SyntaxKind } from '../syntax/kinds'
import { expression } from './expression'
import { stringValue } from './inline'
import { IDENTIFIER, INLINE_SPACES, PATH, VALUE_LITERAL } from './patterns'
import { type Reader, sequence } from './reader'

const prepositions = new Set(['at', 'with', 'to', 'on', 'as', 'from', 'in'])

/** Value mode treats path slashes and negative-number signs as part of the value. */
export function value(reader: Reader): GreenNode {
  if (!reader.enter()) return reader.complete('Error', [reader.take('Unknown', reader.rest.length)])
  const result = readValue(reader)
  reader.depth--
  return result
}

function readValue(reader: Reader): GreenNode {
  const children: GreenElement[] = []
  if (reader.at("'")) return reader.complete('Error', [...children, reader.rejectSingleQuote()])
  if (reader.at('"')) {
    children.push(stringValue(reader))
    return reader.complete('Value', children)
  }
  if (reader.at('$(')) {
    children.push(
      reader.take('Punctuation', 2),
      ...reader.spaces(),
      expression(reader),
      ...reader.spaces(),
      ...reader.expect(')'),
    )
    return reader.complete('ExpressionValue', children)
  }
  if (reader.at('[')) {
    children.push(reader.take('Punctuation', 1))
    sequence(reader, children, '[', value)
    return reader.complete('ListValue', children)
  }
  const literal = VALUE_LITERAL.exec(reader.rest)?.[0]
  if (literal) {
    children.push(reader.take(literalKind(literal), literal.length))
    return reader.complete('Value', children)
  }
  const path = PATH.exec(reader.rest)?.[0]
  if (path) {
    children.push(reader.take(/[/.]/.test(path) ? 'Path' : 'Identifier', path.length))
    if (reader.at('(')) {
      children.push(reader.take('Punctuation', 1))
      sequence(reader, children, '(', value)
      return reader.complete('CallValue', children)
    }
    return reader.complete('Value', children)
  }
  reader.error(DiagnosticMessages[DiagnosticCode.ExpectedSyntax].value)
  if (!reader.done && !/^[)\]},]/.test(reader.rest)) children.push(reader.take('Unknown', 1))
  return reader.complete('Error', children)
}

function literalKind(text: string): SyntaxKind {
  if (text.startsWith('#')) return 'Color'
  if (text.endsWith('s')) return 'Duration'
  if (text === '*') return 'Operator'
  return 'Number'
}

/** Argument shapes depend only on text; binding decides whether a bare name is a flag. */
export function argumentsList(reader: Reader): GreenNode {
  const children: GreenElement[] = []
  while (!reader.done) {
    children.push(...reader.spaces())
    if (reader.done) break
    const start = reader.pos
    const name = IDENTIFIER.exec(reader.rest)?.[0]
    if (name && reader.rest[name.length] === '=' && reader.rest[name.length + 1] !== '=') {
      const named: GreenElement[] = [
        reader.take('Identifier', name.length),
        reader.take('Operator', 1),
      ]
      if (INLINE_SPACES.test(reader.rest))
        reader.error(DiagnosticMessages[DiagnosticCode.ExpectedSyntax].namedArgumentSpacing)
      reader.readInto(named, value)
      children.push(reader.complete('NamedArgument', named))
    } else if (
      name &&
      prepositions.has(name) &&
      (reader.rest.length === name.length || INLINE_SPACES.test(reader.rest.slice(name.length)))
    ) {
      children.push(
        reader.complete('PrepositionArgument', [
          reader.take('Identifier', name.length),
          ...reader.spaces(),
          value(reader),
        ]),
      )
    } else children.push(value(reader))
    if (reader.pos === start || (!reader.done && !INLINE_SPACES.test(reader.rest))) {
      reader.finish(children)
      break
    }
  }
  return reader.complete('Arguments', children)
}

/** Action names are identifiers and their arguments follow the generic value grammar. */
export function actionValue(reader: Reader): GreenNode {
  const name = reader.name()
  if (!name) {
    reader.error(DiagnosticMessages[DiagnosticCode.ExpectedSyntax].actionName)
    return reader.complete('Error', [])
  }
  const children: GreenElement[] = [name]
  if (reader.at('(')) {
    children.push(reader.take('Punctuation', 1))
    sequence(reader, children, '(', value)
    return reader.complete('CallValue', children)
  }
  return reader.complete('Value', children)
}
