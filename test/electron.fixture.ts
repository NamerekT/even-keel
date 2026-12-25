import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import ts from 'typescript'
import { build } from 'vite'

const DESKTOP = join(import.meta.dirname, '..', 'desktop')
const PACKAGE = join(DESKTOP, 'node_modules', 'electron')
const NAMED = join(PACKAGE, 'path.txt')
/** `npm run desktop` puts it there; CI takes the folder's packages without it, and a Linux one has no screen. */
export const electron = existsSync(NAMED) && (process.platform !== 'linux' || process.env.DISPLAY !== undefined) ? join(PACKAGE, 'dist', readFileSync(NAMED, 'utf8').trim()) : undefined

/**
 * Runs a file of `desktop/src` as an app of its own, inside `desktop/`: from there it finds the folder's packages. Its
 * last arguments are `args` and the file for what it says, a JSON.
 */
export async function runElectron<T>(name: string, args: string[], timeout = 45_000): Promise<T> {
  mkdirSync(join(DESKTOP, '.temp'), { recursive: true })
  const folder = mkdtempSync(join(DESKTOP, '.temp', `${name}-`))
  try {
    const main = join(DESKTOP, 'src', `${name}.fixture.ts`)
    await build({ configFile: false, root: DESKTOP, logLevel: 'error', ssr: { external: ['electron', 'playwright-core'] }, build: { ssr: main, outDir: folder, emptyOutDir: false, target: 'node24', rollupOptions: { output: { entryFileNames: 'main.mjs' } } } })
    const preload = readFileSync(join(DESKTOP, 'src', 'site.cts'), 'utf8')
    writeFileSync(join(folder, 'site.cjs'), ts.transpileModule(preload, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2024 } }).outputText)
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    const file = join(folder, 'said.json')
    // Without `--` Electron on Windows does not start when anything follows an argument that is an address.
    await promisify(execFile)(electron!, [join(folder, 'main.mjs'), '--', ...args, file], { env, timeout })
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}
