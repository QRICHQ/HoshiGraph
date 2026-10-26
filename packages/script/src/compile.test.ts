/** End-to-end front-half contracts using the original documentation fixtures. */
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { compile } from './compile'
import { testEnvironment } from './test-environment'
import { fixtures } from './test-support'

it.each(['01-galgame', '02-trial', '03-escape-room', '04-impostor'])(
  '压测样例编译并匹配 IR 快照：%s',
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
  },
)
