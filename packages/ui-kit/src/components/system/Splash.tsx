/** Default `system.splash`: plays images or videos in order on the real clock. */
import type { SplashItem, SplashProps } from '@hoshigraph/plugin-sdk'
import { type ReactNode, useEffect, useRef, useState } from 'react'

export function Splash(props: SplashProps): ReactNode {
  const [index, setIndex] = useState(0)
  const finished = useRef(false)
  const item = props.items[index]
  const next = (): void => setIndex((i) => i + 1)
  useEffect(() => {
    if (item || finished.current) return
    finished.current = true
    props.finish()
  }, [item, props])
  useEffect(() => {
    if (!item) return
    const timer = setTimeout(() => setIndex((i) => i + 1), item.duration)
    return () => clearTimeout(timer)
  }, [item])
  if (!item) return null
  return (
    // The whole screen is the skip control; an unskippable item disables it.
    <button
      type="button"
      className="hg-screen hg-splash"
      data-hg-block=""
      disabled={!item.skippable}
      aria-label="跳过"
      onClick={next}
    >
      <SplashMedia key={index} item={item} onEnded={next} />
    </button>
  )
}

function SplashMedia({ item, onEnded }: { item: SplashItem; onEnded(): void }): ReactNode {
  if (!item.url) return <div className="hg-splash-media hg-splash-missing">{item.name}</div>
  return item.kind === 'video' ? (
    <video
      className="hg-splash-media"
      src={item.url}
      autoPlay
      muted
      playsInline
      onEnded={onEnded}
    />
  ) : (
    <img className="hg-splash-media" src={item.url} alt="" />
  )
}
