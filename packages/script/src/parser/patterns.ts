/** Shared lexical character classes and indentation recovery policy. */
export const IDENTIFIER_START: string = '[\\p{L}_]'
export const IDENTIFIER_PART: string = '[\\p{L}\\p{N}_]'
export const IDENTIFIER_SOURCE: string = `${IDENTIFIER_START}${IDENTIFIER_PART}*`
export const IDENTIFIER: RegExp = new RegExp(`^${IDENTIFIER_SOURCE}`, 'u')
export const COMMAND_NAME: RegExp = new RegExp(
  `^${IDENTIFIER_SOURCE}(?:\\.${IDENTIFIER_SOURCE})?`,
  'u',
)
export const INLINE_SPACE_SOURCE: string = '[ \\t\\u3000]'
export const INLINE_SPACES: RegExp = new RegExp(`^${INLINE_SPACE_SOURCE}+`)
export const INDENT: RegExp = new RegExp(`^${INLINE_SPACE_SOURCE}*`)
export const TRAILING_SPACES: RegExp = new RegExp(`${INLINE_SPACE_SOURCE}+$`)
export const PROPERTY_START: RegExp = new RegExp(`^${IDENTIFIER_SOURCE}\\s*=(?!=)`, 'u')
export const PATH: RegExp = new RegExp(`^\\.?${IDENTIFIER_SOURCE}(?:[/.]${IDENTIFIER_PART}+)*`, 'u')
// Prefix aliases and fence closers historically require ASCII spacing.
const ASCII_SPACE_SOURCE = INLINE_SPACE_SOURCE.replace('\\u3000', '')
export const PREFIX_AS: RegExp = new RegExp(`^as${ASCII_SPACE_SOURCE}`)
export const CLOSING_FENCE: RegExp = new RegExp(`^\`\`\`${ASCII_SPACE_SOURCE}*$`)
export const UNARY: RegExp = new RegExp(`^(?:not(?!${IDENTIFIER_PART})|!|-)`, 'u')
export const EXPRESSION_TOKEN: RegExp = new RegExp(
  `^(?:\\?\\?|\\|\\||&&|==|!=|<=|>=|[+\\-*/]=|[+\\-*/%<>?:.()[\\]]|${IDENTIFIER_SOURCE})`,
  'u',
)
export const VALUE_LITERAL: RegExp = new RegExp(
  `^(?:-?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?(?:ms|s)?|#(?:[\\da-fA-F]{6}|[\\da-fA-F]{3})(?!${IDENTIFIER_PART})|\\*)`,
  'u',
)
export const RECOVERY_WIDTH: Readonly<Record<string, number>> = Object.freeze({
  '\t': 4,
  '\u3000': 2,
})

/** Whether the entire text is a script identifier. */
export function isIdentifier(text: string): boolean {
  return IDENTIFIER.exec(text)?.[0] === text
}
