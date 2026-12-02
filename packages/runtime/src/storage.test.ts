import { Vm } from '@hoshigraph/core'
import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import { options, program } from '../../core/src/vm/test-support'
import {
  createIndexedDBStorage,
  createMemoryStorage,
  type GlobalData,
  type StoredSave,
} from './storage'

describe.each(['memory', 'indexeddb'])('%s storage', (kind) => {
  it('round-trips saves and global data independently, lists and deletes slots, and copies values', async () => {
    const factory = new IDBFactory()
    const storage =
      kind === 'memory' ? createMemoryStorage() : await createIndexedDBStorage('game', factory)
    const vm = Vm.start(options(program([]), {}))
    const save: StoredSave = {
      save: vm.save(),
      summary: { text: 'First', time: 'now', createdAt: 123 },
    }
    const global: GlobalData = {
      persistent: { vars: { unlocked: true }, plays: {} },
      read: ['line'],
      preferences: { textSpeed: 0 },
      unlocks: { cg: [], endings: [], music: [] },
    }
    expect(await storage.global.get()).toBeUndefined()
    expect(await storage.saves.get(0)).toBeUndefined()
    await storage.saves.put(2, save)
    await storage.saves.put(0, save)
    await storage.global.put(global)
    save.summary.text = 'Mutated'
    global.preferences.textSpeed = 90
    expect((await storage.saves.get(2))?.summary.text).toBe('First')
    expect((await storage.global.get())?.preferences.textSpeed).toBe(0)
    expect((await storage.saves.list()).map((s) => s.index)).toEqual([0, 2])
    const read = await storage.saves.get(0)
    if (read) read.summary.text = 'Changed read'
    expect((await storage.saves.get(0))?.summary.text).toBe('First')
    await storage.saves.delete(0)
    expect(await storage.saves.get(0)).toBeUndefined()
    expect((await storage.global.get())?.read).toEqual(['line'])
    storage.close?.()
    if (kind === 'indexeddb') {
      const reopened = await createIndexedDBStorage('game', factory),
        other = await createIndexedDBStorage('other', factory)
      expect((await reopened.saves.get(2))?.summary.text).toBe('First')
      expect(await other.saves.list()).toEqual([])
      expect(await other.global.get()).toBeUndefined()
      reopened.close?.()
      other.close?.()
    }
    vm.dispose()
  })
})

it.each(['memory', 'indexeddb'])(
  'supplies empty unlocks when reading older global records: %s',
  async (kind) => {
    const storage =
      kind === 'memory'
        ? createMemoryStorage()
        : await createIndexedDBStorage('legacy', new IDBFactory())
    const old = { persistent: { vars: { flag: true }, plays: {} }, read: ['line'], preferences: {} }
    await storage.global.put(old as unknown as GlobalData)
    expect(await storage.global.get()).toEqual({
      ...old,
      unlocks: { cg: [], endings: [], music: [] },
    })
    storage.close?.()
  },
)
