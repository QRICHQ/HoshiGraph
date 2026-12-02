import { spawn } from 'node:child_process'

export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun'

/** Process boundary injected into commands so tests drive them without a child process. */
export interface IO {
  browserEndpoint?: () => Promise<string>
  userAgent?: string
  install?(pm: PackageManager, cwd: string): Promise<void>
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
    userAgent: process.env.npm_config_user_agent,
    install(pm, cwd) {
      return new Promise((resolve, reject) => {
        const child = spawn(pm, ['install'], {
          cwd,
          stdio: 'inherit',
          shell: process.platform === 'win32',
        })
        child.once('error', reject)
        child.once('exit', (code, signal) =>
          code === 0 ? resolve() : reject(new Error(`${pm} install exited with ${signal ?? code}`)),
        )
      })
    },
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
  }
}
