import { definePlugin } from '@hoshigraph/plugin-sdk'
import { Bag, describe, type Item } from '../lib/bag.tsx'
import { ITEMS } from '../lib/items.ts'

export type BagHudProps = { items: Item[] }

function BagHud(props: BagHudProps) {
  return <Bag items={props.items} />
}

export default definePlugin({
  id: 'bag',
  setup(api) {
    api.ui.slot('hud.bag', BagHud)
    // On screen for the whole game: the backpack is a projection of the `pocket` variable (item names).
    api.view({
      ui: (view) => {
        const pocket = view.vars.pocket
        if (!Array.isArray(pocket)) return {}
        return { 'hud.bag': { items: describe(pocket as string[], ITEMS) } satisfies BagHudProps }
      },
    })
  },
})
