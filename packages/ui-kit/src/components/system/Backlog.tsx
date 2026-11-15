/**
 * Default `system.backlog` (D181): the interaction points of the rollback history, oldest first.
 * Picking an entry rolls back to it. Knows std-vn's prompt shapes and falls back to plain text.
 */
import { equal, type JsonValue } from '@hoshigraph/core'
import type { BacklogEntry, BacklogProps } from '@hoshigraph/plugin-sdk'
import { type ReactNode, useLayoutEffect, useRef } from 'react'
import { ScreenHeader } from './ScreenHeader'

export function Backlog(props: BacklogProps): ReactNode {
  const list = useRef<HTMLOListElement>(null)
  const last = useRef<HTMLButtonElement>(null)
  // Open at the newest entry, like a chat log; focus it so arrow keys and Enter work at once.
  useLayoutEffect(() => {
    const element = list.current
    if (element) element.scrollTop = element.scrollHeight
    last.current?.focus({ preventScroll: true })
  }, [])
  const newest = props.entries.length - 1
  return (
    <div className="hg-screen hg-backlog" data-hg-block="">
      <ScreenHeader title="历史记录" close={props.close} />
      {props.entries.length === 0 ? (
        <p className="hg-backlog-empty">还没有记录</p>
      ) : (
        <ol className="hg-backlog-list" ref={list}>
          {props.entries.map((entry, index) => (
            // Entries have no identity of their own; the list only ever grows or is replaced.
            // biome-ignore lint/suspicious/noArrayIndexKey: positional history
            <li key={index}>
              <button
                type="button"
                className="hg-backlog-entry"
                data-kind={entry.kind}
                data-current={index === newest ? '' : undefined}
                ref={index === newest ? last : undefined}
                title={index === newest ? undefined : '回到这里'}
                onClick={() => props.jump(index)}
              >
                <Entry entry={entry} />
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

function Entry({ entry }: { entry: BacklogEntry }): ReactNode {
  const show = record(entry.show)
  switch (entry.kind) {
    case 'say':
      return (
        <>
          {typeof show.speaker === 'string' && (
            <span className="hg-backlog-speaker">{show.speaker}</span>
          )}
          <span className="hg-backlog-text">{text(show.text)}</span>
        </>
      )
    case 'choice': {
      const picked = entry.input
        ? entry.options.findIndex((option) => sameInput(option.input, entry.input))
        : -1
      return (
        <ul className="hg-backlog-options">
          {entry.options.map((option, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: labels may repeat
            <li key={i} data-picked={i === picked ? '' : undefined}>
              {option.label}
            </li>
          ))}
        </ul>
      )
    }
    case 'input': {
      const value = entry.input?.value
      return (
        <>
          <span className="hg-backlog-text">{text(show.prompt)}</span>
          {typeof value === 'string' && (
            <span className="hg-backlog-answer">{value || text(show.default)}</span>
          )}
        </>
      )
    }
    default:
      return <span className="hg-backlog-text">{text(show.text) || entry.kind}</span>
  }
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}
function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}
function sameInput(a: Record<string, unknown>, b: Record<string, unknown> | null): boolean {
  return b !== null && equal(a as JsonValue, b as JsonValue)
}
