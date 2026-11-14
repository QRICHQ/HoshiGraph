/** Renders revealed runs as styled spans (bold, color, ruby, …). */
import type { RunStyle } from '@hoshigraph/plugin-sdk'
import type { CSSProperties, ReactNode } from 'react'
import type { VisibleRun } from '../reveal'

export function RichText({ runs }: { runs: readonly VisibleRun[] }): ReactNode {
  return runs.map((run) =>
    run.kind === 'br' ? (
      <br key={run.index} />
    ) : (
      <Run key={run.index} text={run.text} style={run.run.style} />
    ),
  )
}

function Run({ text, style }: { text: string; style: RunStyle | undefined }): ReactNode {
  if (!style) return <span>{text}</span>
  const css: CSSProperties = {}
  if (style.bold) css.fontWeight = 'bold'
  if (style.italic) css.fontStyle = 'italic'
  const lines = [style.underline && 'underline', style.strike && 'line-through'].filter(Boolean)
  if (lines.length) css.textDecoration = lines.join(' ')
  if (style.color) css.color = style.color
  if (style.size) css.fontSize = `${style.size}em`
  const tags = style.tags?.map((tag) => tag.name).join(' ')
  const content = style.ruby ? (
    <ruby>
      {text}
      <rt>{style.ruby}</rt>
    </ruby>
  ) : (
    text
  )
  return (
    <span style={css} data-hg-tags={tags || undefined}>
      {content}
    </span>
  )
}
