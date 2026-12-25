import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import ts from 'typescript'
import { build } from 'vite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { site, type Site } from '../../src/browser/engine.fixture.js'

const DESKTOP = join(import.meta.dirname, '..')
const PACKAGE = join(DESKTOP, 'node_modules', 'electron')
const NAMED = join(PACKAGE, 'path.txt')
/** `npm run desktop` puts it there; CI takes the folder's packages without it, and a Linux one has no screen. */
const electron = existsSync(NAMED) && (process.platform !== 'linux' || process.env.DISPLAY !== undefined) ? join(PACKAGE, 'dist', readFileSync(NAMED, 'utf8').trim()) : undefined

/** The fixture as an app of its own, inside `desktop/`: from there it finds the folder's packages. */
async function pack(folder: string): Promise<void> {
  const main = join(DESKTOP, 'src', 'site-passkeys.fixture.ts')
  await build({ configFile: false, root: DESKTOP, logLevel: 'error', ssr: { external: ['electron', 'playwright-core'] }, build: { ssr: main, outDir: folder, emptyOutDir: false, target: 'node24', rollupOptions: { output: { entryFileNames: 'main.mjs' } } } })
  const preload = readFileSync(join(DESKTOP, 'src', 'site.cts'), 'utf8')
  writeFileSync(join(folder, 'site.cjs'), ts.transpileModule(preload, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2024 } }).outputText)
}

describe.skipIf(electron === undefined)('passkeys in the tabs of sites, in the real Electron', { timeout: 60_000 }, () => {
  let folder: string
  let pages: Site
  let said: { failed?: string; insecure: string; quiet: Record<string, unknown>; button: unknown }

  beforeAll(async () => {
    mkdirSync(join(DESKTOP, '.temp'), { recursive: true })
    folder = mkdtempSync(join(DESKTOP, '.temp', 'passkeys-'))
    const top: string[] = []
    pages = await site({ '/': (_request, response) => void response.writeHead(200, { 'content-type': 'text/html' }).end(top.join('')), '/frame': '<p>frame</p>' })
    const { port } = new URL(pages.origin)
    top.push('<iframe name="same" src="/frame"></iframe>', `<iframe name="other" src="http://127.0.0.1:${port}/frame" allow="publickey-credentials-get *"></iframe>`, '<iframe name="inner" srcdoc="<p>inner</p>"></iframe>')
    await pack(folder)
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    const file = join(folder, 'said.json')
    await promisify(execFile)(electron!, [join(folder, 'main.mjs'), port, file], { env, timeout: 45_000 })
    said = JSON.parse(readFileSync(file, 'utf8')) as typeof said
    expect(said.failed).toBeUndefined()
  }, 60_000)

  afterAll(async () => {
    await pages?.close()
    if (folder !== undefined) rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  })

  it.each(['top', 'same', 'other', 'inner', 'popup', 'popupFrame', 'agent'])('says there is no quiet request, and one asked all the same waits until it is aborted: %s', (where) => {
    expect(said.quiet[where]).toEqual({ available: false, capability: false, first: 'waits', aborted: 'AbortError' })
  })

  it('makes a passkey and gives it to the button, after a quiet request of the page', () => {
    expect(said.button).toEqual({ first: 'waits', reason: 'the button', same: true, password: 'NotSupportedError' })
  })

  it('leaves a page without HTTPS as it is', () => {
    expect(said.insecure).toBe('plain.test,false,undefined,undefined')
  })
})
