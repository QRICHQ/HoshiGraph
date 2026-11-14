import type { JsonObject, PersistentState, ReadonlyJson, SaveData } from '@hoshigraph/core'

export interface StoredSave {
  save: ReadonlyJson<SaveData>
  summary: { text: string; time: string; createdAt: number }
}
export interface Unlocks {
  cg: string[]
  endings: string[]
  music: string[]
}
export interface GlobalData {
  unlocks: Unlocks
  persistent: ReadonlyJson<PersistentState>
  read: readonly string[]
  preferences: JsonObject
}
export interface GameStorage {
  saves: {
    get(index: number): Promise<StoredSave | undefined>
    put(index: number, value: StoredSave): Promise<void>
    list(): Promise<{ index: number; summary: StoredSave['summary'] }[]>
    delete(index: number): Promise<void>
  }
  global: {
    get(): Promise<GlobalData | undefined>
    put(value: GlobalData): Promise<void>
  }
  close?(): void
}

export function createMemoryStorage(): GameStorage {
  const saves = new Map<number, StoredSave>()
  let global: GlobalData | undefined
  return {
    saves: {
      async get(index) {
        return structuredClone(saves.get(index))
      },
      async put(index, value) {
        saves.set(index, structuredClone(value))
      },
      async list() {
        return structuredClone(
          [...saves]
            .sort(([a], [b]) => a - b)
            .map(([index, value]) => ({ index, summary: value.summary })),
        )
      },
      async delete(index) {
        saves.delete(index)
      },
    },
    global: {
      async get() {
        return normalizeGlobal(structuredClone(global))
      },
      async put(value) {
        global = structuredClone(value)
      },
    },
  }
}

/** One database per game; resolve writes only after the transaction commits. */
export function createIndexedDBStorage(
  gameId: string,
  factory: IDBFactory = indexedDB,
): Promise<GameStorage> {
  return new Promise((resolve, reject) => {
    const request = factory.open(`hoshigraph:${gameId}`, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('saves')
      request.result.createObjectStore('global')
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => db.close()
      function transaction<T>(
        store: string,
        mode: IDBTransactionMode,
        run: (store: IDBObjectStore) => IDBRequest<T>,
      ): Promise<T> {
        return new Promise((resolve, reject) => {
          const tx = db.transaction(store, mode)
          const result = run(tx.objectStore(store))
          tx.oncomplete = () => resolve(result.result)
          tx.onabort = () =>
            reject(tx.error ?? result.error ?? new Error('Storage transaction aborted'))
          tx.onerror = () => reject(tx.error ?? result.error)
        })
      }
      resolve({
        saves: {
          get: (index) => transaction('saves', 'readonly', (s) => s.get(index)),
          async put(index, value) {
            await transaction('saves', 'readwrite', (s) => s.put(value, index))
          },
          async delete(index) {
            await transaction('saves', 'readwrite', (s) => s.delete(index))
          },
          list: () =>
            new Promise((resolve, reject) => {
              const tx = db.transaction('saves', 'readonly')
              const rows: { index: number; summary: StoredSave['summary'] }[] = []
              const cursor = tx.objectStore('saves').openCursor()
              cursor.onsuccess = () => {
                const row = cursor.result
                if (!row) return
                rows.push({ index: Number(row.key), summary: (row.value as StoredSave).summary })
                row.continue()
              }
              tx.oncomplete = () => resolve(rows)
              tx.onabort = tx.onerror = () => reject(tx.error)
            }),
        },
        global: {
          get: async () =>
            normalizeGlobal(await transaction('global', 'readonly', (s) => s.get('state'))),
          async put(value) {
            await transaction('global', 'readwrite', (s) => s.put(value, 'state'))
          },
        },
        close: () => db.close(),
      })
    }
  })
}

/** Records written before D171 do not contain unlocks. */
function normalizeGlobal(value: GlobalData | undefined): GlobalData | undefined {
  return value
    ? { ...value, unlocks: value.unlocks ?? { cg: [], endings: [], music: [] } }
    : undefined
}
