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
  UnknownLabel: 'HS6018',
  UnknownOperation: 'HS6019',
  InternalVm: 'HS6020',
  CallbackFailure: 'HS6021',
  InvalidOutcome: 'HS6022',
  InvalidJson: 'HS6023',
  StaleContext: 'HS6024',
  ReadonlyContext: 'HS6025',
  StepLimit: 'HS6026',
  InvalidDuration: 'HS6027',
  LabelParameters: 'HS6028',
  InvalidIterable: 'HS6029',
  BottomReturn: 'HS6030',
  InvalidEntry: 'HS6031',
  UpdateTarget: 'HS6032',
  AsyncCallback: 'HS6033',
  VmReentry: 'HS6034',
  UndeclaredEvent: 'HS6035',
  EventArity: 'HS6036',
  InvalidDetach: 'HS6037',
  HandlerLoopControl: 'HS6038',
  InvalidSave: 'HS6039',
  OtherGame: 'HS6040',
  SliceOwnership: 'HS6041',
  ServiceUnavailable: 'HS6042',
  InvalidRecording: 'HS6043',
  InvalidAnswers: 'HS6044',
  InvalidPrompt: 'HS6045',
  HeadlessStuck: 'HS6046',
  HeadlessLimit: 'HS6047',
  InvalidAnswer: 'HS6048',
  ReplayDivergence: 'HS6049',
  InlineContext: 'HS6050',
  DisposedVm: 'HS6051',
  InvalidStreamName: 'HS6052',
  ArgumentType: 'HS6053',
} as const
export const DiagnosticMessages = {
  HS6053: ({
    name,
    expected,
    actual,
  }: {
    name: string
    expected: string
    actual: string
  }): string => `Argument ${name} expects ${expected}, received ${actual}`,
  HS6050: ({ operation }: { operation: string }): string =>
    `Inline rendering does not allow ${operation}`,
  HS6052: ({ name }: { name: string }): string => `Invalid random stream name: ${name}`,
  HS6051: (): string => 'VM has been disposed',
  HS6046: ({ where }: { where: string }): string => `Headless run is stuck at ${where}`,
  HS6047: ({ where }: { where: string }): string => `Headless run exceeded its limit at ${where}`,
  HS6048: ({ where }: { where: string }): string => `Invalid answer at ${where}`,
  HS6049: ({
    entry,
    op,
    tick,
    reason,
  }: {
    entry: number
    op: string
    tick: number
    reason: string
  }): string => `Replay diverged at entry ${entry} (${op}), tick ${tick}: ${reason}`,

  HS6043: ({ path }: { path: string }): string => `Invalid recording at ${path}`,
  HS6044: ({ path }: { path: string }): string => `Invalid answer list at ${path}`,
  HS6045: ({ op, path }: { op: string; path: string }): string =>
    `Invalid prompt from ${op} at ${path}`,
  HS6041: ({
    target,
    owner,
    actor,
  }: {
    target: string
    owner: string
    actor: string | null
  }): string => `Plugin ${actor ?? 'unknown code'} cannot update slice ${target} owned by ${owner}`,
  HS6042: ({ service }: { service: string }): string => `Service ${service} is unavailable`,
  HS6039: ({ path }: { path: string }): string => `Invalid save data at ${path}`,
  HS6040: ({ expected, actual }: { expected: string; actual: string }): string =>
    `Save belongs to game ${actual}; expected ${expected}`,

  HS6034: (): string => 'VM operations cannot be re-entered during a callback',
  HS6035: ({ name }: { name: string }): string =>
    `Event ${name} is not declared on the emitter's instance chain`,
  HS6036: ({
    name,
    expected,
    actual,
  }: {
    name: string
    expected: number
    actual: number
  }): string => `Event ${name} expects ${expected} arguments, received ${actual}`,
  HS6037: (): string =>
    'Detach is only valid as a run result; detached instances may only park or finish',
  HS6038: (): string => 'Loop control cannot cross a handler fiber target',
  HS6033: ({ callback }: { callback: string }): string =>
    `Callback ${callback} must be synchronous`,
  HS6018: ({ label }: { label: string }): string => `Unknown label: ${label}`,
  HS6019: ({ op }: { op: string }): string => `Unknown operation: ${op}`,
  HS6020: ({ detail }: { detail: string }): string => `Invalid VM state or IR: ${detail}`,
  HS6021: ({ callback, message }: { callback: string; message: string }): string =>
    `Plugin ${callback} failed: ${message}`,
  HS6022: (): string => 'Callback must return an outcome created by its own context or undefined',
  HS6023: ({ name }: { name: string }): string => `${name} must be a JSON value`,
  HS6024: (): string => 'Context is no longer active',
  HS6025: (): string => 'This context cannot modify state or construct outcomes',
  HS6026: ({ limit }: { limit: number }): string =>
    `Logical tick exceeded the step limit of ${limit}`,
  HS6027: (): string => 'Duration and tick must be non-negative safe integers',
  HS6028: ({
    label,
    expected,
    actual,
  }: {
    label: string
    expected: number
    actual: number
  }): string => `Label ${label} expects ${expected} arguments, received ${actual}`,
  HS6029: (): string => 'For iterable must be an array',
  HS6030: (): string => 'The bottom frame cannot return',
  HS6031: ({ kind }: { kind: string }): string => `Invalid block entry: ${kind}`,
  HS6032: ({ target }: { target: string }): string => `Unknown update target: ${target}`,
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
