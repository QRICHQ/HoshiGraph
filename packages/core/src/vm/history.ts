import type { JsonValue } from '@hoshigraph/script'
import { equal } from '../expr/values'
import { copy, type GameState, type JsonObject, type Prompt } from './state'

export type Departure =
  | { kind: 'input'; input: JsonObject }
  | { kind: 'timer' }
  | { kind: 'event'; name: string; args: JsonValue[] }
  | { kind: 'cancel' }
export interface BacklogEntry {
  prompt: Prompt | null
  exit: Departure | null
}
export interface HistoryEntry {
  prompt?: Prompt | null
  state: GameState
  instance: string
  exit?: Departure
}
/** VM-local timeline; entries share immutable committed states. */
export class History {
  private entries: HistoryEntry[] = []
  private cursor = -1
  private departed = false
  private matched = false
  constructor(private readonly capacity: number) {
    if (!Number.isSafeInteger(capacity) || capacity < 0)
      throw new RangeError('rollback must be a non-negative safe integer')
  }
  backlog(instance: string | undefined, live: () => Prompt | null): BacklogEntry[] {
    return this.entries.slice(0, this.cursor + 1).map((entry, index) => ({
      prompt: copy(
        index === this.cursor && entry.instance === instance ? live() : (entry.prompt ?? null),
      ),
      exit: copy(index === this.cursor && !this.departed ? null : (entry.exit ?? null)),
    }))
  }
  departure(instance: string, exit: Departure, prompt: Prompt | null): void {
    const entry = this.entries[this.cursor]
    if (!entry || entry.instance !== instance) return
    entry.prompt = prompt
    if (this.departed) return
    this.matched = entry.exit !== undefined && equal(entry.exit, exit)
    if (!this.matched) this.entries.length = this.cursor + 1
    entry.exit = exit
    this.departed = true
  }
  record(state: GameState, instance: string | undefined): void {
    if (
      !this.capacity ||
      instance === undefined ||
      this.entries[this.cursor]?.instance === instance
    )
      return
    const next = this.entries[this.cursor + 1]
    if (this.matched && next?.instance === instance) {
      next.state = state
      this.cursor++
    } else {
      this.entries.length = this.cursor + 1
      this.entries.push({ state, instance })
      this.cursor++
      if (this.entries.length > this.capacity) {
        this.entries.shift()
        this.cursor--
      }
    }
    this.departed = false
    this.matched = false
  }
  private at(instance: string | undefined): boolean {
    return (
      instance !== undefined && this.entries[this.cursor]?.instance === instance && !this.departed
    )
  }
  counts(instance: string | undefined): { back: number; forward: number } {
    const at = this.at(instance)
    return {
      back: Math.max(0, this.cursor + (at ? 0 : 1)),
      forward: at ? this.entries.length - this.cursor - 1 : 0,
    }
  }
  move(
    direction: 'back' | 'forward',
    instance: string | undefined,
    steps = 1,
  ): GameState | undefined {
    const at = this.at(instance)
    const target =
      direction === 'back' ? this.cursor - steps + (at ? 0 : 1) : at ? this.cursor + 1 : -1
    const entry = this.entries[target]
    if (!entry) return undefined
    this.cursor = target
    this.departed = false
    this.matched = false
    return entry.state
  }
}
