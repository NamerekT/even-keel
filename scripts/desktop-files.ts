import { globSync, readFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'

const ROOT = join(import.meta.dirname, '..')
const at = (path: string) => relative(ROOT, path).split(sep).join('/')

/** What the desktop app loads when it runs: files of the repository, by their paths from its root, and packages. */
export function loadedByDesktop(): { files: Set<string>; packages: Set<string> } {
  const [files, packages] = [new Set<string>(), new Set<string>()]
  const walk = (file: string) => {
    if (files.has(at(file))) return
    files.add(at(file))
    const text = readFileSync(file, 'utf8')
    const named = [...text.matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?'([^']+)'/gm), ...text.matchAll(/\b(?:import|require|(?:createRequire\([^()]*\)|require)\.resolve)\('([^']+)'\)/g)].map(([, from]) => from!)
    for (const from of named) {
      if (from.startsWith('.')) walk(resolve(dirname(file), from.replace(/\.js$/, '.ts')))
      else if (!from.startsWith('node:') && !builtinModules.includes(from)) packages.add(/^(?:@[^/]+\/)?[^/]+/.exec(from)![0])
    }
  }
  for (const entry of ['desktop/src/main.ts', ...globSync('desktop/src/*.cts', { cwd: ROOT })]) walk(join(ROOT, entry))
  return { files, packages }
}
