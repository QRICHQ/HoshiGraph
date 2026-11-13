import {
  type Answer,
  drive,
  Recorder,
  type Recording,
  scripted,
  type VmOptions,
} from '@hoshigraph/core'

export interface Route {
  answers: Answer[]
  recording: Recording
  endings: string[]
}
/** DFS expands the actual prompt, including every available timeout branch. */
export function enumerateRoutes(options: VmOptions): Route[] {
  const routes: Route[] = []
  function visit(answers: Answer[]): void {
    const recorder = Recorder.start(options)
    const result = drive(recorder.vm, scripted(answers))
    if (result.outcome === 'ended') {
      routes.push({
        answers,
        recording: recorder.recording(),
        endings: Object.keys(recorder.vm.persistent.vars.endings ?? {}),
      })
      return
    }
    if (result.outcome !== 'stopped' || result.reason !== 'driver' || !result.site?.prompt?.options)
      throw new Error(`Unexpected DFS outcome: ${JSON.stringify(result)}`)
    for (const index of result.site.prompt.options.keys()) visit([...answers, { option: index }])
    if (recorder.vm.nextTick() !== null) visit([...answers, { wait: 'next' }])
  }
  visit([])
  return routes
}
