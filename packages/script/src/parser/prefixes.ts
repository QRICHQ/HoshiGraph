/** Speculative speaker/block prefixes: construct once, commit only a complete match. */
import { type GreenElement, type GreenNode, node } from '../syntax/green'
import { stringValue } from './inline'
import { PREFIX_AS } from './patterns'
import type { Reader } from './reader'
import { actionValue } from './values'

function attribute(reader: Reader): GreenNode | undefined {
  const dot = reader.take('Punctuation', 1)
  const name = reader.name()
  return name ? node('Attribute', [dot, name]) : undefined
}

function action(reader: Reader): GreenNode {
  return reader.complete('Action', [reader.take('Punctuation', 1), actionValue(reader)])
}

/** Return a prefix and retain its cursor advance, or restore both speculative checkpoints. */
export function prefix(reader: Reader, block: boolean): GreenNode | undefined {
  return reader.speculate(() => (block ? blockPrefix(reader) : speakerPrefix(reader)))
}

function speakerPrefix(reader: Reader): GreenNode | undefined {
  const children: GreenElement[] = []
  if (reader.at('"')) children.push(stringValue(reader))
  else {
    const name = reader.name()
    if (!name) return undefined
    children.push(name)
  }
  while (reader.at('.')) {
    const part = attribute(reader)
    if (!part) return undefined
    children.push(part)
  }
  let spacing = reader.spaces()
  children.push(...spacing)
  if (spacing.length && PREFIX_AS.test(reader.rest)) {
    const display: GreenElement[] = [reader.take('Keyword', 2), ...reader.spaces()]
    if (!reader.at('"')) return undefined
    display.push(stringValue(reader))
    children.push(node('DisplayName', display))
    spacing = reader.spaces()
    children.push(...spacing)
  }
  while (reader.at('~')) {
    if (!spacing.length) return undefined
    children.push(action(reader))
    spacing = reader.spaces()
    children.push(...spacing)
  }
  if (!reader.at(':') && !reader.at('：')) return undefined
  children.push(reader.take('Punctuation', 1))
  return node('SpeakerPrefix', children)
}

function blockPrefix(reader: Reader): GreenNode | undefined {
  const children: GreenElement[] = []
  let end = reader.pos
  let count = 0
  while (reader.at('.') || reader.at('~')) {
    const part = reader.at('.') ? attribute(reader) : action(reader)
    if (!part) return undefined
    children.push(part)
    const spacing = reader.spaces()
    children.push(...spacing)
    if (spacing.length) {
      end = reader.pos
      count = children.length
    }
  }
  if (!count) return undefined
  reader.pos = end
  return reader.complete('BlockPrefix', children.slice(0, count))
}
