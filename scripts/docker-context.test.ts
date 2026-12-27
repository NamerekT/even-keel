/**
 * Only what `.dockerignore` lets in reaches `docker build`, and the image is built at a release tag alone: what the
 * build reads is held to the list here instead.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\.{1,2}\/[^'"?]+)/g

const read = (path: string): string => readFileSync(`${ROOT}/${path}`, 'utf8')

const rules = read('.dockerignore')
  .split(/\r?\n/)
  .filter((line) => line && !line.startsWith('#'))
  .map((line) => ({ allow: line.startsWith('!'), pattern: line.replace(/^!/, '') }))

/** The last rule that matches wins, as in Docker. */
const admitted = (file: string): boolean => rules.reduce((is, rule) => (posix.matchesGlob(file, rule.pattern) ? rule.allow : is), true)

const sources = (folder: string): string[] =>
  readdirSync(`${ROOT}/${folder}`, { recursive: true, encoding: 'utf8' })
    .map((file) => `${folder}/${file.replaceAll('\\', '/')}`)
    .filter((file) => /\.tsx?$/.test(file) && !file.includes('node_modules'))

/** The file a relative import names; TypeScript sources are imported as `.js`. */
function resolve(from: string, specifier: string): string | undefined {
  const path = posix.join(posix.dirname(from), specifier)
  const stem = path.replace(/\.js$/, '')
  return [path, `${stem}.ts`, `${stem}.tsx`, `${path}/index.ts`].find(
    (file) => existsSync(`${ROOT}/${file}`) && statSync(`${ROOT}/${file}`).isFile(),
  )
}

/** The files and everything they import, directly or not. */
function withImports(roots: string[]): string[] {
  const found = new Set(roots)
  for (const file of found) {
    if (!/\.tsx?$/.test(file)) continue
    for (const [, specifier] of read(file).matchAll(IMPORT)) {
      const imported = resolve(file, specifier!)
      if (imported) found.add(imported)
    }
  }
  return [...found]
}

describe('the Docker build context', () => {
  it('admits every file the build compiles or runs', () => {
    const scripts = (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts
    const run = ['build', 'build:server'].flatMap((name) => scripts[name]!.match(/scripts\/[\w-]+\.ts/g) ?? [])
    // `tsc` checks the page's tests too; the server's and Tally's are excluded from it.
    const compiled = [...sources('src'), ...sources('tally/src')].filter((file) => !file.endsWith('.test.ts'))

    const missing = withImports([...run, ...compiled, ...sources('web')]).filter((file) => !admitted(file))

    expect(missing, 'add these to .dockerignore').toEqual([])
  })
})
