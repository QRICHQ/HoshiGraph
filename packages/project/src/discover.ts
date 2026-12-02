import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { ProjectDiagnostics } from './diagnostics'
import { comparePaths, errorCode } from './internal'
import type { ProjectDiagnostic, ProjectFiles } from './types'

export async function discoverFiles(
  root: string,
): Promise<{ files: ProjectFiles; diagnostics: ProjectDiagnostic[] }> {
  const diagnostics = new ProjectDiagnostics()
  const files: ProjectFiles = { scripts: [], locks: [], characters: [], unreadable: [] }
  async function entries(dir: string) {
    try {
      return (await readdir(path.join(root, dir), { withFileTypes: true }))
        .filter((entry) => !entry.name.startsWith('.') && entry.name !== 'node_modules')
        .sort((a, b) => comparePaths(a.name, b.name))
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return []
      if (dir === 'scripts' || dir.startsWith('scripts/')) files.unreadable.push(dir)
      diagnostics.report(
        'HS5101',
        { file: dir || '.', reason: errorCode(error) },
        { file: dir || '.' },
      )
      return []
    }
  }
  async function scripts(dir: string): Promise<void> {
    for (const entry of await entries(dir)) {
      const file = `${dir}/${entry.name}`
      if (entry.isSymbolicLink())
        diagnostics.report('HS5102', { file, reason: 'symbolic links are not followed' }, { file })
      else if (entry.isDirectory()) await scripts(file)
      else if (entry.isFile()) {
        if (file.endsWith('.hoshi')) files.scripts.push(file)
        else if (file.endsWith('.hoshi.lock')) files.locks.push(file)
      }
    }
  }
  for (const entry of await entries('')) {
    if (entry.isSymbolicLink() && (entry.name === 'scripts' || entry.name === 'characters'))
      diagnostics.report(
        'HS5102',
        { file: entry.name, reason: 'symbolic links are not followed' },
        { file: entry.name },
      )
    if (entry.isFile() && entry.name.endsWith('.hoshi'))
      diagnostics.report(
        'HS5102',
        { file: entry.name, reason: 'scripts belong in scripts/' },
        { file: entry.name },
      )
    if (!entry.isDirectory()) continue
    if (entry.name === 'scripts') await scripts('scripts')
    if (entry.name === 'characters')
      for (const character of await entries('characters')) {
        if (character.isFile() && character.name.endsWith('.yaml'))
          files.characters.push(`characters/${character.name}`)
      }
    if (entry.name === 'plugins')
      files.plugins = (await entries('plugins'))
        .filter(
          (entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts'),
        )
        .map((entry) => `plugins/${entry.name}`)
  }
  for (const list of Object.values(files)) list.sort(comparePaths)
  return { files, diagnostics: diagnostics.items }
}
