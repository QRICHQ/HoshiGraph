import { useHost } from '@hoshigraph/ui-kit'
import { useEffect, useRef, useState } from 'react'

/** Catalog entry for a carried item: `icon` picks the picture in the theme CSS. */
export type ItemInfo = { icon: string; text: string }
export type Item = { name: string } & ItemInfo

/** Joins carried item names with their catalog entries; unknown names get a blank entry. */
export function describe(
  names: readonly string[],
  catalog: Readonly<Record<string, ItemInfo>>,
): Item[] {
  return names.map((name) => {
    const info = Object.hasOwn(catalog, name) ? catalog[name] : undefined
    return { name, icon: info?.icon ?? 'unknown', text: info?.text ?? '' }
  })
}

const BAG_SLOTS = 8

/** Backpack button (top left) with the item count, a pickup toast and the inventory panel. */
export function Bag({ items }: { items: Item[] }) {
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const [toast, setToast] = useState<Item | null>(null)
  // Toast only live pickups: not items already carried on mount, nor changes from loading or rollback.
  const host = useHost()
  const previous = useRef(items.map((item) => item.name))
  useEffect(() => {
    const before = new Set(previous.current)
    previous.current = items.map((item) => item.name)
    if (host.mode() === 'restore') return
    const last = items.filter((item) => !before.has(item.name)).at(-1)
    if (!last) return
    setToast(last)
    const timer = setTimeout(() => setToast(null), 2600)
    return () => clearTimeout(timer)
  }, [items, host])
  useEffect(() => {
    if (!open) return
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      event.preventDefault()
      setOpen(false)
    }
    window.addEventListener('keydown', close, true)
    return () => window.removeEventListener('keydown', close, true)
  }, [open])
  const selected = items.find((item) => item.name === picked) ?? items.at(-1)
  return (
    <>
      <button
        type="button"
        className="ng-bag"
        aria-label={`背包（${items.length} 件）`}
        aria-expanded={open}
        data-new={toast ? true : undefined}
        onClick={() => setOpen(!open)}
      >
        <span className="ng-icon" data-icon="bag" />
        {items.length > 0 && <span className="ng-bag-count">{items.length}</span>}
      </button>
      {toast && !open && (
        <div className="ng-toast" key={toast.name} role="status">
          <span className="ng-icon" data-icon={toast.icon} />
          <span>
            <small>获得</small>
            {toast.name}
          </span>
        </div>
      )}
      {open && (
        <div className="ng-bag-layer" data-hg-block="">
          <button
            type="button"
            className="ng-bag-backdrop"
            aria-label="关闭背包"
            tabIndex={-1}
            onClick={() => setOpen(false)}
          />
          <section className="ng-bag-panel" aria-label="背包">
            <header>
              <h2>背包</h2>
              <button
                type="button"
                className="ng-bag-close"
                aria-label="关闭"
                onClick={() => setOpen(false)}
              >
                ×
              </button>
            </header>
            <div className="ng-bag-body">
              <ul className="ng-bag-grid">
                {Array.from({ length: Math.max(BAG_SLOTS, items.length) }, (_, index) => {
                  const item = items[index]
                  if (!item)
                    // biome-ignore lint/suspicious/noArrayIndexKey: empty slots are interchangeable
                    return <li key={`empty-${index}`} className="ng-slot" data-empty="" />
                  return (
                    <li key={item.name} className="ng-slot">
                      <button
                        type="button"
                        aria-pressed={item === selected}
                        aria-label={item.name}
                        onClick={() => setPicked(item.name)}
                      >
                        <span className="ng-icon" data-icon={item.icon} />
                      </button>
                    </li>
                  )
                })}
              </ul>
              <div className="ng-bag-detail">
                {selected ? (
                  <>
                    <span className="ng-icon ng-bag-picture" data-icon={selected.icon} />
                    <h3>{selected.name}</h3>
                    <p>{selected.text}</p>
                  </>
                ) : (
                  <p className="ng-bag-empty">什么都没有。</p>
                )}
              </div>
            </div>
          </section>
        </div>
      )}
    </>
  )
}
