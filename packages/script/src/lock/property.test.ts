import { expect, it } from 'vitest'
import { compile } from '../compile'
import { testEnvironment } from '../test-environment'
import { applyLocks, lockEntries, randomGenerator } from '../test-support'
import { serialize } from './format'
import { idPattern } from './id'
import type { LabelRename, LockFile, LockInput } from './types'

// Label renames retain their input collection order. Moving records to another output lock may change it
// on the next compile; the pre-existing IR fields still satisfy the same fixpoint.
function inputRenames(locks: LockInput[]): LabelRename[] {
  const seen = new Set<string>()
  return [...locks]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .flatMap((input) => (JSON.parse(input.text) as LockFile).labelRenames)
    .filter((record) => {
      const key = JSON.stringify([record.from, record.to])
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
}

const seeds = process.env.HOSHI_ID_SEEDS?.split(',').map(Number) ?? [73, 7411, 20261027]
it.each(seeds)(
  'reaches a deterministic fixed point with unique IDs and stable identities at unchanged positions after random multi-file edits with seed %s',
  (seed) => {
    const random = randomGenerator(seed)
    const pick = (length: number): number => Math.floor(random() * length)
    const labels = Array.from({ length: 4 }, (_, i) => ({
      name: `part${i}`,
      file: i % 2 ? 'b.hoshi' : 'a.hoshi',
      pin: `唯一锚点${i}守护星空`,
      lines: Array.from({ length: 5 }, (_, j) => `第${i}段第${j}句：今天一起寻找星星`),
    }))
    const files = (): { path: string; text: string }[] =>
      ['a.hoshi', 'b.hoshi'].map((path) => ({
        path,
        text: labels
          .filter((l) => l.file === path)
          .map((l) => `# ${l.name}\n${l.pin}\n${l.lines.join('\n')}`)
          .join('\n'),
      }))
    const env = testEnvironment()
    const firstFiles = files()
    const first = compile({ files: firstFiles, env })
    let locks = applyLocks([], first.locks)
    const pinned = new Map(
      lockEntries(locks)
        .filter((e) => e.text?.startsWith('唯一锚点'))
        .map((e) => [e.text, e.id]),
    )
    const shuffled = <T>(values: T[]): T[] => {
      const result = [...values]
      for (let i = result.length - 1; i > 0; i--) {
        const j = pick(i + 1)
        const a = result[i]
        const b = result[j]
        if (a !== undefined && b !== undefined) {
          result[i] = b
          result[j] = a
        }
      }
      return result
    }
    const operations = new Set<number>()
    for (let step = 0; step < 90; step++) {
      const label = labels[pick(labels.length)]
      const other = labels[pick(labels.length)]
      if (!label || !other) throw new Error('fixture')
      // Cycle operations so every seed exercises all operations, randomize operands.
      const operation = step % 9
      operations.add(operation)
      const index = pick(label.lines.length)
      const line = label.lines[index]
      if (operation === 0) label.lines.splice(index, 0, `新句${seed}之${step}：清风拂过森林`)
      else if (operation === 1 && line) label.lines.splice(index, 1)
      else if (operation === 2 && line) label.lines[index] = `${line}呀`
      else if (operation === 3 && line)
        label.lines[index] = line.startsWith('hina: ') ? line.slice(6) : `hina: ${line}`
      else if (operation === 4 && line) {
        label.lines.splice(index, 1)
        label.lines.splice(pick(label.lines.length + 1), 0, line)
      } else if (operation === 5 && line) {
        label.lines.splice(index, 1)
        other.lines.splice(pick(other.lines.length + 1), 0, line)
      } else if (operation === 6 && line) other.lines.splice(pick(other.lines.length + 1), 0, line)
      else if (operation === 7) {
        const old = label.name
        label.name = `renamed${seed}_${step}`
        locks = locks.map((input) => {
          if (input.path !== `${label.file}.lock`) return input
          const lock = JSON.parse(input.text) as LockFile
          lock.labelRenames.push({ from: old, to: label.name })
          return { path: input.path, text: serialize(lock) }
        })
      } else if (operation === 8) label.file = label.file === 'a.hoshi' ? 'b.hoshi' : 'a.hoshi'
      const input = files()
      const result = compile({ files: input, locks, env })
      expect(
        result.diagnostics.filter((d) => d.severity === 'error'),
        `seed ${seed}, step ${step}`,
      ).toEqual([])
      expect(result.program).toBeDefined()
      expect(compile({ files: shuffled(input), locks: shuffled(locks), env })).toEqual(result)
      expect(result.program?.renames).toEqual(inputRenames(locks))
      locks = applyLocks(locks, result.locks)
      const again = compile({ files: input, locks, env })
      expect(again.locks, `fixpoint seed ${seed}, step ${step}`).toEqual([])
      expect(again.program?.renames).toEqual(inputRenames(locks))
      const { renames: _before, ...beforeIR } = result.program ?? {}
      const { renames: _after, ...afterIR } = again.program ?? {}
      expect(afterIR).toEqual(beforeIR)
      expect(again.ids?.changes).toEqual([])
      const entries = lockEntries(locks)
      const live = entries.map((e) => e.id)
      const dead = locks.flatMap((l) =>
        (JSON.parse(l.text) as LockFile).tombstones.map((t) => t.id),
      )
      expect(new Set([...live, ...dead]).size).toBe(live.length + dead.length)
      expect([...live, ...dead].every((id) => idPattern.test(id))).toBe(true)
      for (const entry of entries.filter((e) => pinned.has(e.text)))
        expect(entry.id).toBe(pinned.get(entry.text))
      expect(entries.filter((e) => pinned.has(e.text))).toHaveLength(4)
      // Throwing away all history regenerates the same first-generation cache for this source.
      const fresh = compile({ files: input, env })
      expect(compile({ files: shuffled(input), locks: [], env }).locks).toEqual(fresh.locks)
    }
    expect(operations.size).toBe(9)
    expect(compile({ files: firstFiles, locks: [], env })).toEqual(first)
  },
)
