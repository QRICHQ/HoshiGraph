import { lstat, mkdir, open, readFile, unlink } from 'node:fs/promises'
import { findPackageJSON } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { findProject } from '@hoshigraph/project'
import { isIdentifier } from '@hoshigraph/script'
import { type IO, UsageError } from '../io'
import { Report } from '../report'

export async function newPlugin(
  io: IO,
  action: string,
  name: string,
  template = 'command',
): Promise<number> {
  if (action !== 'new') throw new UsageError('Expected plugin new <name>')
  if (!name || name === 'core' || !isIdentifier(name))
    throw new UsageError(`Invalid plugin id: ${name}`)
  if (!['command', 'tag', 'slot'].includes(template))
    throw new UsageError('Expected --template command, tag or slot')
  const { location, diagnostics } = await findProject(io.cwd)
  if (!location) {
    const report = new Report(io)
    report.add(diagnostics)
    io.stdout.write(await report.human())
    return 1
  }
  const manifest = findPackageJSON('./', import.meta.url)
  if (!manifest) throw new Error('Cannot locate the CLI package')
  const ext = template === 'slot' ? 'tsx' : 'ts'
  const source = await readFile(
    path.join(path.dirname(manifest), 'templates/plugin', `${template}.${ext}`),
    'utf8',
  )
  const directory = path.join(location.root, 'plugins')
  await mkdir(directory, { recursive: true })
  if (!(await lstat(directory)).isDirectory())
    throw new UsageError('Expected plugins/ to be a directory')
  const file = `${name}.${ext}`
  const destination = path.join(directory, file)
  const sibling = `${name}.${ext === 'tsx' ? 'ts' : 'tsx'}`
  async function checkSibling(): Promise<void> {
    const existing = await lstat(path.join(directory, sibling)).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
      },
    )
    if (existing) throw new UsageError(`Plugin already exists: plugins/${sibling}`)
  }
  await checkSibling()
  const handle = await open(destination, 'wx').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'EEXIST') throw new UsageError(`Plugin already exists: plugins/${file}`)
    throw error
  })
  try {
    // A concurrent scaffold may have claimed the other extension after the first check.
    await checkSibling()
    await handle.writeFile(source.replaceAll('__ID__', name))
  } catch (error) {
    await unlink(destination)
    throw error
  } finally {
    await handle.close()
  }
  io.stdout.write(`Created plugins/${file}\n`)
  if (template === 'slot') {
    // Projects created before D198 lack the component dependencies.
    const parent = pathToFileURL(path.join(location.root, 'package.json'))
    const missing = ['@hoshigraph/ui-kit', 'react'].filter((name) => {
      try {
        return !findPackageJSON(name, parent)
      } catch {
        return true
      }
    })
    if (missing.length) io.stdout.write(`Install ${missing.join(' and ')} to use this component\n`)
  }
  return 0
}
