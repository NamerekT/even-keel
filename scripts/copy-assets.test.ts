import { readFileSync, readdirSync } from 'node:fs'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { HOOK_MODULES } from './copy-assets.js'

const root = fileURLToPath(new URL('..', import.meta.url))
/** The folders `tsc` compiles into `dist/` (`tsconfig.json`). */
const compiled = ['src', 'tally/src']

const isCompiled = (file: string) => compiled.some((folder) => file.startsWith(`${folder}/`))

const imports = (file: string, code: string) =>
  ts.preProcessFile(code, true, true).importedFiles
    .map(({ fileName }) => fileName)
    .filter((name) => name.startsWith('.'))
    .map((name) => posix.join(posix.dirname(file), name))

/** What the emitted module loads from outside the compiled folders: an import of types alone is gone from it. */
function outside(file: string): string[] {
  const source = readFileSync(join(root, file), 'utf8')
  if (imports(file, source).every(isCompiled)) return []
  const emitted = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext } })
  return imports(file, emitted.outputText).filter((path) => !isCompiled(path))
}

it('copies every module the compiled code imports from outside the compiled folders', () => {
  const sources = compiled.flatMap((folder) =>
    readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' })
      .map((path) => posix.join(folder, path.replaceAll('\\', '/')))
      // Tests are not compiled and fixtures are left out of the package (`package.json`, `files`).
      .filter((path) => /\.tsx?$/.test(path) && !/(\.test|[./]fixture)\.tsx?$/.test(path)),
  )
  const needed = new Set(sources.flatMap(outside))
  // A Set grows while it is walked, so this follows what the copied modules import in turn.
  for (const file of needed) for (const next of imports(file, readFileSync(join(root, file), 'utf8'))) needed.add(next)

  expect([...needed].filter((file) => !HOOK_MODULES.includes(file))).toEqual([])
})
