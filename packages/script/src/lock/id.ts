import { canonicalJson, fnv1a64 } from '../ir/hash'
import type { LockEntry } from './types'

const alphabet = '0123456789abcdefghjkmnpqrstvwxyz'
const letters = alphabet.slice(10)
export const idPattern: RegExp = /^[abcdefghjkmnpqrstvwxyz][0123456789abcdefghjkmnpqrstvwxyz]{7}$/

/** Missing textHash is encoded as null; occurrence ordinals start at zero. */
export function freshId(
  label: string,
  entry: Pick<LockEntry, 'kind' | 'sig' | 'textHash'>,
  n: number,
  used: Set<string>,
): string {
  for (let attempt = 0; ; attempt++) {
    let bits = BigInt(
      `0x${fnv1a64(canonicalJson({ label, kind: entry.kind, sig: entry.sig, textHash: entry.textHash ?? null, n, attempt }))}`,
    )
    let tail = ''
    for (let i = 0; i < 7; i++) {
      tail = alphabet[Number(bits & 31n)] + tail
      bits >>= 5n
    }
    const id = letters[Number(bits % BigInt(letters.length))] + tail
    if (!used.has(id)) {
      used.add(id)
      return id
    }
  }
}
