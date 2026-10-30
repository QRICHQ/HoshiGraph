const stack: string[] = []

export function runAs<T>(plugin: string, fn: () => T): T {
  stack.push(plugin)
  try {
    return fn()
  } finally {
    stack.pop()
  }
}
export function actingPlugin(): string | undefined {
  return stack.at(-1)
}
