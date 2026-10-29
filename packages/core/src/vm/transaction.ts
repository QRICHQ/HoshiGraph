import { current, type Draft, type Immer, isDraft } from 'immer'
import { SeededRandom } from '../expr/random'
import { deepFreeze, type VmSnapshot } from './state'

/** A single outer draft owns both game and persistent changes. */
export class Transaction {
  readonly draft: VmSnapshot
  readonly random: SeededRandom
  constructor(
    private readonly immer: Immer,
    base: VmSnapshot,
    private readonly dev: boolean,
  ) {
    this.draft = immer.createDraft(base) as unknown as VmSnapshot
    this.random = new SeededRandom(base.state.rng)
  }
  plain<T>(value: T): T {
    return isDraft(value) ? (current(value as Draft<object>) as T) : value
  }
  view<T>(value: T): T {
    const plain = this.plain(value)
    // current() unwraps drafts; committed frozen subtrees can be shared without copying.
    return this.dev ? deepFreeze(plain) : plain
  }
  commit(): VmSnapshot {
    this.draft.state.rng = this.random.state
    return this.immer.finishDraft(this.draft)
  }
  discard(): void {
    this.immer.finishDraft(this.draft)
  }
}
