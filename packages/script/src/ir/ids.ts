import { canonicalJson, fnv1a64 } from './hash'

export interface IdInput {
  file: string
  label: string
  path: (string | number)[]
  kind: 'node' | 'item' | 'branch' | 'handler'
}
export type IdAssigner = (input: IdInput) => string
/** Provisional structural identities; persistent migration belongs to .hoshi.lock. */
export const provisionalId: IdAssigner = (input) => fnv1a64(canonicalJson({ ...input }))
