/**
 * The name a tab gets by itself for a page file a person opens, before a number is put on a taken one. The page tells it
 * from a name somebody chose, so it is here without `node:*`.
 */
export function fileTabName(path: string): string {
  const name = path.split(/[\\/]/).pop()!
  return name.replace(/(?<=.)\.[^.]*$/, '').replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0, 36) || 'page'
}
