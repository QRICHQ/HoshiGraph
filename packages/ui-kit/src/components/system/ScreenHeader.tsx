import type { ReactNode } from 'react'

export function ScreenHeader({ title, close }: { title: string; close(): void }): ReactNode {
  return (
    <header>
      <h2>{title}</h2>
      <button type="button" className="hg-close" onClick={() => close()}>
        返回
      </button>
    </header>
  )
}
