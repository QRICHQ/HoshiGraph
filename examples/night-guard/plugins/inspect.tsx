import { definePlugin, type MountContext, plainText } from '@hoshigraph/plugin-sdk'
import { type PointerEvent, useRef, useState } from 'react'
import { isOpen, loopingMenu } from '../lib/menu.ts'

type Card = {
  name: string
  room: string
  born: string
  issued: string
  expires: string
  number: string
}
type Resident = { room: string; name: string }
type Option = { label: string; chosen: boolean; select: () => void }

export type InspectProps = {
  card: Card | null
  roster: Resident[]
  log: string[]
  options: Option[]
}

const TABS = [
  ['roster', '名册'],
  ['log', '日志'],
] as const
type Tab = (typeof TABS)[number][0]

type Point = { x: number; y: number }
// Where the card lands when handed over: on the counter, just left of the desk (design pixels).
const CARD_START: Point = { x: 420, y: 600 }
// The card stays where the player left it while the same visitor is at the window.
let placed: { number: string; at: Point } | null = null

/** The visitor's ID card, loose on the counter: drag it anywhere, e.g. next to the roster. */
function IdCard({ card }: { card: Card }) {
  const [at, setAt] = useState<Point>(() =>
    placed?.number === card.number ? placed.at : CARD_START,
  )
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{ pointer: Point; from: Point; factor: number } | null>(null)
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current
    if (!start) return
    const element = event.currentTarget
    const layer = element.offsetParent as HTMLElement | null
    const maxX = (layer?.offsetWidth ?? 1920) - element.offsetWidth
    const maxY = (layer?.offsetHeight ?? 1080) - element.offsetHeight
    const next = {
      x: Math.min(
        Math.max(start.from.x + (event.clientX - start.pointer.x) / start.factor, 0),
        maxX,
      ),
      y: Math.min(
        Math.max(start.from.y + (event.clientY - start.pointer.y) / start.factor, 0),
        maxY,
      ),
    }
    placed = { number: card.number, at: next }
    setAt(next)
  }
  return (
    <div
      className="ng-card"
      style={{ left: at.x, top: at.y }}
      data-dragging={dragging || undefined}
      onPointerDown={(event) => {
        // Pointer deltas are screen pixels; the UI root is scaled from design pixels.
        // Measure the unrotated layer, not the tilted card.
        const layer = event.currentTarget.offsetParent as HTMLElement | null
        const factor = layer ? layer.getBoundingClientRect().width / layer.offsetWidth || 1 : 1
        drag.current = { pointer: { x: event.clientX, y: event.clientY }, from: at, factor }
        event.currentTarget.setPointerCapture(event.pointerId)
        setDragging(true)
      }}
      onPointerMove={move}
      onPointerUp={() => {
        drag.current = null
        setDragging(false)
      }}
      onPointerCancel={() => {
        drag.current = null
        setDragging(false)
      }}
    >
      <div className="ng-card-head">青枫公寓 · 住户证</div>
      <dl>
        <dt>姓名</dt>
        <dd>{card.name}</dd>
        <dt>房号</dt>
        <dd>{card.room}</dd>
        <dt>出生</dt>
        <dd>{card.born}</dd>
        <dt>签发</dt>
        <dd>{card.issued}</dd>
        <dt>有效期至</dt>
        <dd>{card.expires}</dd>
      </dl>
      <div className="ng-card-number">{card.number}</div>
    </div>
  )
}

/** The inspection desk: roster and handover log beside the visitor, questions below, the ID card loose on the counter. */
function InspectDesk(props: InspectProps) {
  const [tab, setTab] = useState<Tab>('roster')
  return (
    <div className="ng-inspect">
      <div className="ng-desk">
        <div className="ng-tabs" role="tablist">
          {TABS.map(([id, name]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className="ng-tab"
              onClick={() => setTab(id)}
            >
              {name}
            </button>
          ))}
        </div>
        <div className="ng-sheet" data-tab={tab}>
          {tab === 'roster' && (
            <table className="ng-roster">
              <tbody>
                {props.roster.map((resident) => (
                  <tr key={resident.room}>
                    <th>{resident.room}</th>
                    <td>{resident.name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {tab === 'log' && (
            <ol className="ng-log">
              {props.log.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ol>
          )}
        </div>
        <div className="ng-asks">
          {props.options.map((option) => (
            <button
              key={option.label}
              type="button"
              className="ng-ask"
              data-chosen={option.chosen || undefined}
              data-verdict={option.label === '开门' || option.label === '不开' || undefined}
              onClick={option.select}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      {props.card && <IdCard card={props.card} />}
    </div>
  )
}

function mount(ctx: MountContext): void {
  const dispatch = ctx.dispatch
  ctx.ui.mount('overlay.inspect', (v): InspectProps | null => {
    if (!isOpen(v.parked)) return null
    return {
      card: (v.args.card ?? null) as Card | null,
      roster: (v.args.roster ?? []) as Resident[],
      log: (v.args.log ?? []) as string[],
      options: v.items
        .filter((item) => item.if && !item.spent)
        .map((item) => ({
          label: plainText(item.label),
          chosen: v.isRead(item.id),
          select: () => dispatch({ kind: 'choice', item: item.id }),
        })),
    }
  })
}

export default definePlugin({
  id: 'inspect',
  setup(api) {
    api.ui.slot('overlay.inspect', InspectDesk)
    api.command(
      'inspect',
      loopingMenu({
        ai: {
          description:
            'Inspection desk: the resident roster and the log, plus the ID card (draggable) once `card` is set; each item is a question or verdict, and the desk returns after its body until `until` is true.',
          pitfalls: [
            'Set the variable used by `until` in the verdict items, or the desk never ends.',
          ],
        },
        args: {
          card: { type: 'any', reactive: true },
          roster: { type: 'any', reactive: true },
          log: { type: 'any', reactive: true },
        },
        mount,
      }),
    )
  },
})
