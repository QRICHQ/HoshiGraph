/** Process boundary injected into commands so tests drive them without a child process. */
export interface IO {
  cwd: string
  stdin: NodeJS.ReadableStream & { isTTY?: boolean }
  stdout: NodeJS.WritableStream & { isTTY?: boolean }
  stderr: NodeJS.WritableStream & { isTTY?: boolean }
}

/** Raised for wrong arguments; main() turns it into exit code 2. */
export class UsageError extends Error {}

export function processIO(): IO {
  return {
    cwd: process.cwd(),
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
  }
}
