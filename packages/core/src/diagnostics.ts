/** Runtime diagnostics have no source range; the VM supplies node context. */
export const DiagnosticCode = {
  InternalExpression: 'HS6001',
  OperandType: 'HS6002',
  NonFinite: 'HS6003',
  DivisionByZero: 'HS6004',
  Container: 'HS6005',
  ObjectKey: 'HS6006',
  ArrayIndex: 'HS6007',
  UnknownFunction: 'HS6008',
  FunctionArity: 'HS6009',
  FunctionEffect: 'HS6010',
  RandomUnavailable: 'HS6011',
  FunctionResult: 'HS6012',
  EmptyCollection: 'HS6013',
  InvalidBounds: 'HS6014',
  RandomState: 'HS6015',
  AssignmentTarget: 'HS6016',
  ArrayWrite: 'HS6017',
} as const
export const DiagnosticMessages = {
  HS6001: ({ operation }: { operation: string }): string =>
    `Invalid internal expression: ${operation}`,
  HS6002: ({ operation }: { operation: string }): string => `Invalid operand type for ${operation}`,
  HS6003: (): string => 'Expression produced a non-finite number',
  HS6004: (): string => 'Division or remainder by zero',
  HS6005: (): string => 'Member access requires an array or object',
  HS6006: (): string => 'Object keys must be strings or finite numbers',
  HS6007: (): string => 'Array indices must be non-negative integers',
  HS6008: ({ name }: { name: string }): string => `Unknown function: ${name}`,
  HS6009: ({
    name,
    min,
    max,
    actual,
  }: {
    name: string
    min: number
    max?: number
    actual: number
  }): string => `${name} expects ${min}..${max ?? 'many'} arguments, received ${actual}`,
  HS6010: ({
    name,
    effect,
    allow,
    statement,
  }: {
    name: string
    effect: string
    allow: string
    statement: boolean
  }): string =>
    `Function ${name} has effect ${effect}, but this position allows ${allow}${statement ? ' or root write' : ''}`,
  HS6011: ({ name }: { name: string }): string => `Function ${name} requires a random cursor`,
  HS6012: ({ name }: { name: string }): string => `Function ${name} returned a non-JSON value`,
  HS6013: ({ name }: { name: string }): string => `${name} requires a non-empty collection`,
  HS6014: ({ name }: { name: string }): string => `Invalid bounds for ${name}`,
  HS6015: (): string =>
    'Random seed and counter must be non-negative safe integers; counter is exhausted at the safe integer limit',
  HS6016: (): string => 'Assignment target must root in a state or persistent variable',
  HS6017: (): string => 'Array assignment requires an existing element',
} as const
export type RuntimeCode = keyof typeof DiagnosticMessages
export type RuntimeParameters<K extends RuntimeCode> =
  Parameters<(typeof DiagnosticMessages)[K]> extends []
    ? Record<string, never>
    : Parameters<(typeof DiagnosticMessages)[K]>[0]
export class RuntimeError<K extends RuntimeCode = RuntimeCode> extends Error {
  constructor(
    readonly code: K,
    readonly params: RuntimeParameters<K>,
  ) {
    super((DiagnosticMessages[code] as (params: RuntimeParameters<K>) => string)(params))
    this.name = 'RuntimeError'
  }
}
