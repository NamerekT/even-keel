import { readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('..', import.meta.url))

/**
 * Groups of files that are one file to an import on a disk that ignores case (Windows, macOS): `./LaunchPick.js` is
 * looked up as `.ts` first, and `launchPick.ts` answers for `LaunchPick.tsx`. Code goes without its extension, since
 * an import finds it by trying them; a stylesheet is imported by its whole name, so `LaunchPick.tsx` and
 * `launchPick.css` live together.
 */
function sameNames(paths: readonly string[]): string[][] {
  const groups = Map.groupBy(paths, (path) => path.replace(/\.[cm]?[jt]sx?$/i, '').toLowerCase())
  return [...groups.values()].filter((group) => group.length > 1)
}

const filesOf = (dir: string): string[] =>
  readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))

describe('file names', () => {
  it('finds names that differ only by case or by the extension of code', () => {
    expect(sameNames(['web/a/launchPick.ts', 'web/a/LaunchPick.tsx', 'web/b/launchPick.ts'])).toEqual([['web/a/launchPick.ts', 'web/a/LaunchPick.tsx']])
    expect(sameNames(['a/pick.test.ts', 'a/Pick.test.tsx', 'a/pick.ts'])).toEqual([['a/pick.test.ts', 'a/Pick.test.tsx']])
    expect(sameNames(['a/Forge.css', 'a/forge.css', 'a/Forge.tsx'])).toEqual([['a/Forge.css', 'a/forge.css']])
  })

  it.each(['src', 'web/src'])('no two files of %s are one on a disk that ignores case', (dir) => {
    const files = filesOf(dir)
    expect(files.length).toBeGreaterThan(100)
    expect(sameNames(files)).toEqual([])
  })
})
