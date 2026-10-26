/** Pratt expressions and assignment statements with tight syntax ranges. */
import { DiagnosticCode, DiagnosticMessages } from '../diagnostics'
import { type GreenElement, type GreenNode, node, token } from '../syntax/green'
import type { TextRange } from '../syntax/kinds'
import { stringValue } from './inline'
import { EXPRESSION_TOKEN, UNARY } from './patterns'
import { type Reader, sequence } from './reader'

const precedence: Readonly<Record<string, number>> = {
  '??': 2,
  '||': 2,
  or: 2,
  '&&': 3,
  and: 3,
  '==': 4,
  '!=': 4,
  '<': 5,
  '<=': 5,
  '>': 5,
  '>=': 5,
  in: 5,
  '+': 6,
  '-': 6,
  '*': 7,
  '/': 7,
  '%': 7,
}

interface BinaryInfo {
  operator: string
  logical?: TextRange
  coalescing?: TextRange
}

// Preserve the first conflicting token without rewalking an operand subtree.
const binaryInfo = new WeakMap<GreenNode, BinaryInfo>()

function peek(reader: Reader): string {
  const rest = reader.rest.trimStart()
  return EXPRESSION_TOKEN.exec(rest)?.[0] ?? ''
}

/** Pratt expressions retain the original prefix, postfix, and infix tokens. */
export function expression(reader: Reader, minimum = 0): GreenNode {
  if (!reader.enter()) return reader.complete('Error', [reader.take('Unknown', reader.rest.length)])
  let left = primary(reader)
  while (!reader.done) {
    const op = peek(reader)
    if (op === '.' || op === '[' || op === '(') {
      const children: GreenElement[] = [left, ...reader.spaces(), reader.take('Punctuation', 1)]
      if (op === '.') {
        children.push(...reader.spaces())
        const name = reader.name()
        if (name) children.push(name)
        else reader.error(DiagnosticMessages[DiagnosticCode.ExpectedSyntax].memberName)
        left = reader.complete('MemberExpression', children)
      } else if (op === '[') {
        children.push(
          ...reader.spaces(),
          expression(reader),
          ...reader.spaces(),
          ...reader.expect(']'),
        )
        left = reader.complete('IndexExpression', children)
      } else {
        sequence(reader, children, '(', expression)
        left = reader.complete('CallExpression', children)
      }
      continue
    }
    if (op === '?' && minimum === 0) {
      const children: GreenElement[] = [
        left,
        ...reader.spaces(),
        reader.take('Operator', 1),
        ...reader.spaces(),
        expression(reader),
        ...reader.spaces(),
        ...reader.expect(':'),
        ...reader.spaces(),
        expression(reader),
      ]
      left = reader.complete('ConditionalExpression', children)
      continue
    }
    const power = Object.hasOwn(precedence, op) ? precedence[op] : undefined
    if (power === undefined || power < minimum) break
    const children: GreenElement[] = [left, ...reader.spaces()]
    const operatorStart = reader.pos
    children.push(reader.take('Operator', op.length))
    children.push(...reader.spaces())
    const right = expression(reader, power + 1)
    const leftConflict = conflictingOperator(binaryInfo.get(left), op)
    const rightConflict = conflictingOperator(binaryInfo.get(right), op)
    if (leftConflict || rightConflict) {
      const start = leftConflict ? operatorStart : (rightConflict?.start ?? 0)
      const size = leftConflict
        ? op.length
        : (rightConflict?.end ?? 0) - (rightConflict?.start ?? 0)
      reader.error(
        DiagnosticMessages[DiagnosticCode.MixedCoalescing],
        DiagnosticCode.MixedCoalescing,
        size,
        start,
      )
    }
    children.push(right)
    const previous = binaryInfo.get(left)
    const following = binaryInfo.get(right)
    left = reader.complete('BinaryExpression', children)
    const range = { start: operatorStart, end: operatorStart + op.length }
    binaryInfo.set(left, {
      operator: op,
      logical: previous?.logical ?? (isLogical(op) ? range : following?.logical),
      coalescing: previous?.coalescing ?? (op === '??' ? range : following?.coalescing),
    })
  }
  reader.depth--
  return left
}

/** Precedence guarantees that unparenthesized mixing is visible at an operand root. */
function conflictingOperator(
  operand: BinaryInfo | undefined,
  operator: string,
): TextRange | undefined {
  if (operator === '??' && operand && isLogical(operand.operator)) return operand.logical
  if (isLogical(operator) && operand?.operator === '??') return operand.coalescing
  return undefined
}

function isLogical(operator: string): boolean {
  return ['&&', '||', 'and', 'or'].includes(operator)
}

function primary(reader: Reader): GreenNode {
  const children: GreenElement[] = []
  const op = UNARY.exec(reader.rest)?.[0]
  if (op) {
    children.push(reader.take('Operator', op.length), ...reader.spaces(), expression(reader, 8))
    return reader.complete('UnaryExpression', children)
  }
  if (reader.at("'")) return reader.complete('Error', [...children, reader.rejectSingleQuote()])
  if (reader.at('"')) {
    children.push(stringValue(reader))
    return reader.complete('LiteralExpression', children)
  }
  if (reader.at('(')) {
    children.push(
      reader.take('Punctuation', 1),
      ...reader.spaces(),
      expression(reader),
      ...reader.spaces(),
      ...reader.expect(')'),
    )
    return reader.complete('ParenthesizedExpression', children)
  }
  if (reader.at('[')) {
    children.push(reader.take('Punctuation', 1))
    sequence(reader, children, '[', expression)
    return reader.complete('ArrayExpression', children)
  }
  if (reader.at('{')) {
    children.push(reader.take('Punctuation', 1), ...reader.spaces())
    while (!reader.done && !reader.at('}')) {
      const property: GreenElement[] = []
      const name = reader.name()
      if (name) property.push(name)
      else if (reader.at('"')) property.push(stringValue(reader))
      else if (reader.at("'")) property.push(node('Error', [reader.rejectSingleQuote()]))
      else {
        reader.error(DiagnosticMessages[DiagnosticCode.ExpectedSyntax].propertyName)
        break
      }
      property.push(
        ...reader.spaces(),
        ...reader.expect(':'),
        ...reader.spaces(),
        expression(reader),
      )
      children.push(reader.complete('ObjectProperty', property), ...reader.spaces())
      if (!reader.at(',')) break
      children.push(reader.take('Punctuation', 1), ...reader.spaces())
    }
    children.push(...reader.expect('}'))
    return reader.complete('ObjectExpression', children)
  }
  const number = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(reader.rest)?.[0]
  if (number) {
    children.push(reader.take('Number', number.length))
    return reader.complete('LiteralExpression', children)
  }
  const name = reader.name()
  if (name) {
    const keyword = ['true', 'false', 'null'].includes(name.text)
    children.push(keyword ? token('Keyword', name.text) : name)
    return reader.complete(keyword ? 'LiteralExpression' : 'IdentifierExpression', children)
  }
  reader.error(DiagnosticMessages[DiagnosticCode.ExpectedSyntax].expression)
  // Leave delimiters to the caller; consume other invalid input to guarantee progress.
  if (!reader.done && !/^[)\]},:]/.test(reader.rest)) children.push(reader.take('Unknown', 1))
  return reader.complete('Error', children)
}

/** Assignments are statements, never expression operators. */
export function assignment(reader: Reader): GreenNode {
  const left = expression(reader)
  const children: GreenElement[] = [left, ...reader.spaces()]
  const op = /^(?:[+\-*/]=|=(?!=))/.exec(reader.rest)?.[0]
  if (op) {
    if (!['IdentifierExpression', 'MemberExpression', 'IndexExpression'].includes(left.kind)) {
      reader.error(DiagnosticMessages[DiagnosticCode.ExpectedSyntax].assignmentTarget)
    }
    children.push(reader.take('Operator', op.length), ...reader.spaces(), expression(reader))
    return reader.complete('Assignment', children)
  }
  if (left.kind !== 'CallExpression')
    reader.error(DiagnosticMessages[DiagnosticCode.ExpectedSyntax].stateStatement)
  return reader.complete('CallStatement', children)
}
