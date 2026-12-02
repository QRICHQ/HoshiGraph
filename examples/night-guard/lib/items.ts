import type { ItemInfo } from './bag.tsx'

/**
 * What the guard can carry, shown in the backpack. Keys are the names the script puts in `pocket`;
 * `icon` picks the picture in theme/custom.css. Plugins cannot read `@data` tables, so the catalog lives here.
 */
export const ITEMS: Readonly<Record<string, ItemInfo>> = {
  手电筒: {
    icon: 'flashlight',
    text: '老周抽屉里的铁皮手电。光圈不大，照清一面墙刚好够。',
  },
  配电箱钥匙: {
    icon: 'fusebox_key',
    text: '一把小铜钥匙，胶布上歪歪扭扭写着"配电箱"。',
  },
  饺子: {
    icon: 'dumplings',
    text: '林婆婆塞给我的饺子，花布包着，还是温的。她说今天九月十四，是老周的生日。',
  },
}
