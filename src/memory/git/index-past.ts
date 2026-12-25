import type { GitResult } from '../../git/types.js'
import { MEMORY_INDEX, parseMemoryFile, type MemoryFact } from '../record.js'
import { indexLines, ownDescription, unsettled, type IndexPast, type IndexVersion } from './reindex.js'

/** The commits a sync's changes are counted from. */
export interface PastCommits {
  /** Where the copy and the network last agreed; `null` — never. */
  base: string | null
  /** The network's tip as fetched, before anything of this copy is pushed. */
  network: string
}

/**
 * What `reindex` asks about the index before this sync (BTN-2429), read from the memory's own history, so no state is
 * kept for it. Every git process counts (BTN-1870): an index whose lines all say their descriptions asks nothing, and a
 * record is read at an old commit only when it changed since and its line says something else. `null` — nothing to ask.
 */
export async function indexPast(
  run: (...args: string[]) => Promise<GitResult>,
  index: string,
  files: ReadonlyMap<string, MemoryFact>,
  { base, network }: PastCommits,
): Promise<IndexPast | null> {
  const { doubled, reworded } = unsettled(index, files)
  if (doubled.size === 0 && reworded.size === 0) return null
  const versionAt = async (commit: string): Promise<IndexVersion> => {
    const descriptions = new Map<string, string>()
    const changed = await run('diff', '--name-only', '--no-renames', '-z', commit, 'HEAD')
    for (const file of changed.code === 0 ? changed.out.split('\0') : []) {
      const fact = files.get(file)
      if (fact === undefined || !(doubled.has(file) || reworded.has(file))) continue
      const text = await run('show', `${commit}:${file}`)
      if (text.code === 0) descriptions.set(file, ownDescription(parseMemoryFile(text.out, file.slice(0, -'.md'.length))))
    }
    const lines = await run('show', `${commit}:${MEMORY_INDEX}`)
    return { descriptions, lines: new Set(lines.code === 0 ? indexLines(lines.out) : []) }
  }
  const theirs = await versionAt(network)
  return { base: base === null ? null : base === network ? theirs : await versionAt(base), network: theirs }
}
