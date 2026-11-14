import { expect, it } from 'vitest'
import { compile } from '../compile'
import { testEnvironment } from '../test-environment'
import { collectEndings } from './index'

function build(text: string) {
  return compile({ files: [{ path: 'test.hoshi', text }], env: testEnvironment(), entry: 'start' })
}
it.each([
  '@end complete',
  '-> other [reset]',
  '$flag = true',
  '$record.score += 1',
  '$record["score"] = 2',
])('rejects progress changes reachable through calls and jumps: %s', (operation) => {
  const result = build(
    `@persistent\n  flag = false\n  record = {score: 0}\n# start\n@end\n# _title\n@call helper\n# helper\n-> nested\n# nested\n@if true\n  ${operation}\n# other\n@end`,
  )
  expect(result.program).toBeUndefined()
  expect(result.diagnostics).toContainEqual(
    expect.objectContaining({ code: 'HS2402', severity: 'error' }),
  )
})
it('allows persistent reads and progress changes outside title reachability', () => {
  const result = build(
    '@persistent\n  flag = false\n@state\n  value = false\n# start\n$flag = true\n@end win\n# _title\n$value = flag\n@call helper\n# helper\n$value = false',
  )
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
  expect(result.program).toBeDefined()
})
it('terminates cyclic title reachability and reports a shared violation once', () => {
  const result = build(
    '# start\n@end\n# _title\n@call helper\n-> helper\n# helper\n@end\n-> _title',
  )
  expect(result.diagnostics.filter((d) => d.code === 'HS2402')).toHaveLength(1)
})
it('collects all named endings once in source order, including nested branches', () => {
  const result = build(
    '# start\n@if true\n  @end second\n@else\n  @end first\n# other\n@end second\n# last\n@end',
  )
  if (!result.program) throw new Error(JSON.stringify(result.diagnostics))
  expect(collectEndings(result.program)).toEqual(['second', 'first'])
})
