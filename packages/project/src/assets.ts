import type { Dirent } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import path from 'node:path'

import { solidColor } from '@hoshigraph/core'
import type { BindEnvironment } from '@hoshigraph/script'

const imageExtensions = new Set(['.avif', '.webp', '.png', '.jpg', '.jpeg', '.gif', '.svg'])
const audioExtensions = new Set(['.ogg', '.mp3', '.m4a', '.wav', '.opus', '.flac'])

export async function loadAssetCheck(root: string): Promise<BindEnvironment['assets']> {
  if (!(await stat(path.join(root, 'assets'), { throwIfNoEntry: false }))) return undefined
  const images = new Set<string>()
  const audio = new Set<string>()
  const names = new Set<string>()
  for await (const file of assetFiles(root)) {
    const extension = path.posix.extname(file)
    const name = file.slice(0, file.length - extension.length)
    const ext = extension.toLowerCase()
    names.add(name)
    if (imageExtensions.has(ext)) images.add(name)
    if (audioExtensions.has(ext)) audio.add(name)
  }
  return (kind, name) => {
    switch (kind) {
      case 'play':
      case 'screen':
        return true
      case 'image':
        return !!solidColor(name) || images.has(name)
      case 'mask':
        return images.has(name)
      case 'audio':
        return audio.has(name)
      default:
        return names.has(name)
    }
  }
}

const preference = ['avif', 'webp', 'png', 'jpg', 'ogg', 'mp3', 'm4a']
/** Walk regular files only, including files without a logical asset name. */
export async function* assetFiles(
  root: string,
  exclude?: string,
  relative = '',
): AsyncGenerator<string> {
  let entries: Dirent[]
  try {
    entries = await readdir(path.join(root, 'assets', relative), { withFileTypes: true })
  } catch (error) {
    if (!relative && (error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    const file = path.posix.join(relative, entry.name)
    if (path.join(root, 'assets', file) === exclude) continue
    if (entry.isDirectory()) yield* assetFiles(root, exclude, file)
    else if (entry.isFile()) yield file
  }
}

export interface AssetScanOptions {
  warn?: (message: string) => void
  base?: '/' | './'
  exclude?: string
}

export async function scanAssets(
  root: string,
  { warn = console.warn, base = '/', exclude }: AssetScanOptions = {},
): Promise<Record<string, string>> {
  const candidates = new Map<string, string[]>()
  for await (const file of assetFiles(root, exclude)) {
    const extension = path.posix.extname(file)
    if (!extension) continue
    const name = file.slice(0, -extension.length)
    if (solidColor(name)) continue
    const group = candidates.get(name) ?? []
    group.push(file)
    candidates.set(name, group)
  }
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
        return [name, `${base}assets/${files[0]?.split('/').map(encodeURIComponent).join('/')}`]
      }),
  )
}
