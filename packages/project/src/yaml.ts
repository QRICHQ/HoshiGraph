import { parseDocument } from 'yaml'
import type { ProjectDiagnostics } from './diagnostics'

/** Shared YAML 1.2 parsing and source ranges for characters and data. */
export function parseYaml(
  text: string,
  file: string,
  diagnostics: ProjectDiagnostics,
): ReturnType<typeof parseDocument> | undefined {
  const doc = parseDocument(text, {
    version: '1.2',
    schema: 'core',
    uniqueKeys: true,
    prettyErrors: false,
  })
  if (!doc.errors.length) return doc
  for (const error of doc.errors)
    diagnostics.report(
      'HS5104',
      { reason: error.message },
      {
        file,
        range: {
          start: Math.min(error.pos[0], text.length),
          end: Math.min(error.pos[1], text.length),
        },
      },
    )
  return undefined
}
