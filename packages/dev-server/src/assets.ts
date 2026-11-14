import type { Dirent } from 'node:fs'
import { readdir } from 'node:fs/promises'
import path from 'node:path'

const preference = ['avif', 'webp', 'png', 'jpg', 'ogg', 'mp3', 'm4a']
/** Symlinks are deliberately not followed outside the assets tree. */
export async function scanAssets(
  root: string,
  warn: (message: string) => void = console.warn,
): Promise<Record<string, string>> {
  const candidates = new Map<string, string[]>()
  async function walk(relative: string): Promise<void> {
    let entries: Dirent[]
    try {
      entries = await readdir(path.join(root, 'assets', relative), { withFileTypes: true })
    } catch (error) {
      if (!relative && (error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const file = path.posix.join(relative, entry.name)
      if (entry.isDirectory()) await walk(file)
      else if (entry.isFile()) {
        const extension = path.posix.extname(file)
        if (!extension) continue
        const name = file.slice(0, -extension.length)
        if (name === 'black' || name === 'white' || /^#[a-f\d]{6}$/i.test(name)) continue
        const group = candidates.get(name) ?? []
        group.push(file)
        candidates.set(name, group)
      }
    }
  }
  await walk('')
  return Object.fromEntries(
    [...candidates]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([name, files]) => {
        const rank = (file: string): number => {
          const i = preference.indexOf(path.posix.extname(file).slice(1).toLowerCase())
          return i < 0 ? preference.length : i
        }
        files.sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0))
        if (files.length > 1)
          warn(`Asset collision for ${name}: using ${files[0]}; candidates: ${files.join(', ')}`)
        return [name, `/assets/${files[0]?.split('/').map(encodeURIComponent).join('/')}`]
      }),
  )
}
