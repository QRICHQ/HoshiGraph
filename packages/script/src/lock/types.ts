import type { SrcRef } from '../ir/types'

export type EntityKind = 'node' | 'item' | 'branch' | 'handler'
export interface LockEntry {
  id: string
  kind: EntityKind
  op?: string
  sig: string
  textHash?: string
  text?: string
  candidates?: string[]
}
export interface Tombstone extends Omit<LockEntry, 'candidates'> {
  label: string
  prev: string | null
  removedIn?: string
}
export interface LabelRename {
  from: string
  to: string
}
export interface LockFile {
  version: 1
  labels: Record<string, LockEntry[]>
  tombstones: Tombstone[]
  labelRenames: LabelRename[]
}
export interface LockInput {
  path: string
  text: string
}
export interface LockUpdate {
  path: string
  text: string | null
}
export interface IdChange {
  type: 'added' | 'removed' | 'moved' | 'revived' | 'changed'
  id: string
  file: string
  label: string
  textChanged?: boolean
  sigChanged?: boolean
}
export interface Ambiguity {
  id: string
  file: string
  label: string
  src: SrcRef
  text?: string
  candidates: { id: string; label: string; text?: string }[]
}
export interface IdReport {
  changes: IdChange[]
  ambiguities: Ambiguity[]
}
