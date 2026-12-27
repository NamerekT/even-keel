// @vitest-environment node
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const src = fileURLToPath(new URL('.', import.meta.url))
// `import type` and `export type` are erased; a bare, side-effect or dynamic import is not.
const IMPORT = /^[ \t]*(?:import|export)\s+(type\s+)?(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)(?!\.[A-Z])/gm

const fileOf = (path: string): string | undefined =>
  [path, path.replace(/\.js$/, '.ts'), path.replace(/\.js$/, '.tsx')].find((each) => existsSync(each) && statSync(each).isFile())

it('reaches no Node module from the page: the browser has none, and the page would not open', () => {
  const seen = new Set([resolve(src, 'main.tsx')])
  const found: string[] = []
  for (const file of seen) {
    for (const [, typeOnly, named, dynamic] of readFileSync(file, 'utf8').matchAll(IMPORT)) {
      const spec = named ?? dynamic!
      if (typeOnly !== undefined) continue
      if (spec.startsWith('node:')) found.push(`${spec} in ${relative(resolve(src, '../..'), file)}`)
      if (!spec.startsWith('.') || spec.endsWith('.css')) continue
      const next = fileOf(resolve(dirname(file), spec))
      if (next !== undefined) seen.add(next)
    }
  }
  expect(seen.size).toBeGreaterThan(200)
  expect(found).toEqual([])
})
