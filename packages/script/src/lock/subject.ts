/** Internal binder-to-migration records; never serialized or publicly exported. */
import type { SrcRef } from '../ir/types'
import type { LockEntry } from './types'

export interface Subject extends Omit<LockEntry, 'id' | 'candidates'> {
  file: string
  label: string
  src: SrcRef
  target: { id: string }
}
