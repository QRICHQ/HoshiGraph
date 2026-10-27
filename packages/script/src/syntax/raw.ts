/** Shared raw-content normalization for lowering and formatter fingerprints. */
export function dedentRaw(text: string, columns: number): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(new RegExp(`^ {0,${columns}}`), ''))
    .join('\n')
}
