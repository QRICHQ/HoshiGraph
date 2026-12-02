/** End-to-end front-half contracts using the original documentation fixtures. */
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { compile } from './compile'
import { parse as parseLock, serialize } from './lock/format'
import { idPattern } from './lock/id'
import { testEnvironment } from './test-environment'
import { applyLocks, fixtures, lockEntries } from './test-support'

it.each(['01-galgame', '02-trial', '03-escape-room', '04-impostor'])(
  'compiles the stress fixture and matches its IR snapshot for %s',
  (sample) => {
    const files = fixtures
      .filter((f) => f.name.startsWith(sample))
      .map((f) => ({ path: `${f.name}.hoshi`, text: f.text }))
    const result = compile({ files, env: testEnvironment() })
    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    expect(result.program).toBeDefined()
    const snapshot = JSON.parse(
      readFileSync(new URL(`./__snapshots__/${sample}.ir.json`, import.meta.url), 'utf8'),
    )
    expect(result.program).toEqual(snapshot)
    expect(JSON.stringify(result.program)).toBe(JSON.stringify(snapshot))
    const locks = applyLocks([], result.locks)
    for (const lock of locks) {
      const text = readFileSync(new URL(`./__snapshots__/${lock.path}`, import.meta.url), 'utf8')
      expect(lock.text).toBe(text)
      const parsed = parseLock(text, lock.path)
      expect(parsed.diagnostics).toEqual([])
      expect(parsed.lock).toBeDefined()
      if (parsed.lock) expect(serialize(parsed.lock)).toBe(text)
    }
    const entries = lockEntries(locks)
    expect(entries.every((entry) => idPattern.test(entry.id))).toBe(true)
    expect(
      entries
        .filter((entry) => entry.textHash !== undefined)
        .every((entry) => typeof entry.text === 'string' && entry.text === entry.text.trim()),
    ).toBe(true)
    const irIds: string[] = []
    JSON.stringify(result.program, (key, value: unknown) => {
      if (key === 'id' && typeof value === 'string') irIds.push(value)
      return value
    })
    expect(entries.map((e) => e.id).sort()).toEqual(irIds.sort())
    expect(compile({ files, env: testEnvironment(), locks }).locks).toEqual([])
  },
)

it.each(['01-galgame', '02-trial', '03-escape-room', '04-impostor'])(
  'prevents the stress fixture entry from falling through a label for %s',
  (sample) => {
    const entry = sample === '02-trial' ? 'trial_start' : 'start'
    const result = compile({
      files: fixtures
        .filter((file) => file.name.startsWith(sample))
        .map((file) => ({ path: `${file.name}.hoshi`, text: file.text })),
      env: testEnvironment(),
      entry,
    })
    expect(result.diagnostics.filter((diagnostic) => diagnostic.code === 'HS2401')).toEqual([])
    expect(result.program?.labels[entry]).toBeDefined()
  },
)
