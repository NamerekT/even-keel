import { globSync, readFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..', '..')
const at = (path: string) => relative(ROOT, path).split(sep).join('/')

/** What the app loads when it runs: its own files from the repository's root, and the packages. */
function loaded(entries: string[]): { files: Set<string>; packages: Set<string> } {
  const [files, packages] = [new Set<string>(), new Set<string>()]
  const walk = (file: string) => {
    if (files.has(at(file))) return
    files.add(at(file))
    const text = readFileSync(file, 'utf8')
    const named = [...text.matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?'([^']+)'/gm), ...text.matchAll(/\b(?:import|require)\('([^']+)'\)/g)].map(([, from]) => from!)
    for (const from of named) {
      if (from.startsWith('.')) walk(resolve(dirname(file), from.replace(/\.js$/, '.ts')))
      else if (!from.startsWith('node:') && !builtinModules.includes(from)) packages.add(from)
    }
  }
  for (const entry of entries) walk(join(ROOT, entry))
  return { files, packages }
}

const { files, packages } = loaded(['desktop/src/main.ts', ...globSync('desktop/src/*.cts', { cwd: ROOT }).map((path) => path.split(sep).join('/'))])

/** The lines under `files:` of the installer's settings. */
const packed = [.../^files:\r?\n((?: {2}(?:-|#) .*\r?\n)+)/m.exec(readFileSync(join(ROOT, 'desktop/electron-builder.yml'), 'utf8'))![1]!.matchAll(/^ {2}- (.*?)\r?$/gm)].map(([, line]) => line!)

it('packs every file the app loads, and no folder it does not', () => {
  const ours = packed.filter((line) => line.startsWith('dist/src/')).map((line) => line.slice('dist/'.length))
  const taken = (file: string) => ours.find((line) => (line.endsWith('/**') ? file.startsWith(line.slice(0, -2)) : file === line.replace(/\.js$/, '.ts')))
  const needed = [...files].filter((file) => file.startsWith('src/'))
  expect(needed.length).toBeGreaterThan(20)
  expect(needed.filter((file) => taken(file) === undefined)).toEqual([])
  expect(ours.filter((line) => !needed.some((file) => taken(file) === line))).toEqual([])
})

it('has every package it loads, of the version the service has', () => {
  const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), 'utf8')) as { dependencies: Record<string, string> }
  const [app, service] = [read('desktop/package.json'), read('package.json')]
  expect([...packages].sort()).toEqual(['electron', ...Object.keys(app.dependencies)].sort())
  expect(app.dependencies['playwright-core']).toBe(service.dependencies['playwright-core']!.replace(/^\^/, ''))
})
