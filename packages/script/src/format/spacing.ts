import type { SyntaxKind } from '../syntax/kinds'
import { nameSyntax } from '../syntax/navigation'
import { type SyntaxElement, SyntaxNode, SyntaxToken } from '../syntax/red'

const brackets = new Set([
  'ParenthesizedExpression',
  'CallExpression',
  'IndexExpression',
  'ArrayExpression',
  'CallValue',
  'ListValue',
  'ExpressionValue',
  'ParameterList',
])
const spelling = (element: SyntaxElement, kind: SyntaxKind): string =>
  element instanceof SyntaxToken && element.kind === kind ? element.text : ''

/** Only the gap between adjacent direct children is changed; leaves are never printed. */
export function spacing(
  owner: SyntaxNode,
  left: SyntaxElement,
  right: SyntaxElement,
  original: string,
): string | undefined {
  const a = spelling(left, 'Punctuation')
  const b = spelling(right, 'Punctuation')
  if (right.kind === 'Comment') return undefined
  if (right.kind === 'ModifierGroup') return ' '
  if (owner.kind === 'LabelLine' && right.kind === 'ParameterList') return ''
  if (b === ',') return ''
  if (a === ',') return original ? ' ' : ''
  if (brackets.has(owner.kind)) {
    if (['(', '[', '$('].includes(a) || [')', ']'].includes(b) || b === '(' || b === '[') return ''
  }
  switch (owner.kind) {
    case 'LabelLine':
    case 'StateLine':
    case 'JumpLine':
    case 'ListItem':
      if (
        ['#', '##', '$', '->', '-'].includes(a) &&
        owner.children().find((element) => element.kind !== 'Whitespace') === left
      )
        return ' '
      break
    case 'CommandLine':
      if (a === '@') return ''
      return ' '
    case 'Arguments':
    case 'PrepositionArgument':
    case 'ForClause':
    case 'Assignment':
    case 'BinaryExpression':
    case 'ConditionalExpression':
    case 'BlockPrefix':
    case 'DisplayName':
      return ' '
    case 'ModifierGroup':
      return a === '[' || b === ']' ? '' : ' '
    case 'PropertyLine': {
      const command = owner.parent?.parent
      const name =
        command?.kind === 'CommandLine' ? spelling(nameSyntax(command), 'Identifier') : ''
      return name === 'state' || name === 'persistent' ? ' ' : ''
    }
    case 'UnaryExpression':
      return spelling(left, 'Operator') === 'not' || original ? ' ' : ''
    case 'ObjectExpression':
      if (a === '{' && b === '}') return ''
      if (a === '{' || b === '}') return ' '
      break
    case 'ObjectProperty':
      return b === ':' ? '' : ' '
    case 'SpeakerPrefix':
      return right.kind === 'DisplayName' || right.kind === 'Action' ? ' ' : ''
    case 'TextLine':
      if (left.kind === 'SpeakerPrefix' && left instanceof SyntaxNode) {
        const colon = left.children().at(-1)
        return colon && spelling(colon, 'Punctuation') === '：' ? '' : ' '
      }
      break
    case 'BlockLine':
      if (left.kind === 'BlockPrefix') return ' '
      break
    case 'InlineTag':
    case 'Interpolation':
    case 'InlineAction':
    case 'ClosingTag':
    case 'Attribute':
    case 'Action':
    case 'MemberExpression':
    case 'NamedArgument':
      return ''
    case 'InlineCommand':
      return right.kind === 'Arguments' ? ' ' : ''
  }
  return undefined
}
