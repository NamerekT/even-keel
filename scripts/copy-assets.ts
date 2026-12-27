/**
 * The build's last step: what `tsc` does not emit and the compiled code reads next to itself — Tally's SQL steps
 * (`tally/src/migrations.ts` reads them by `import.meta.url`), the modules shared with the plugin's hooks
 * (`src/` imports them by a relative path) and the phrase dictation's settings are checked with. The npm
 * package runs only from `dist/` (BTN-265).
 */
import { cpSync, statSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/** The plugin's modules the compiled code loads, those they import in turn included. */
export const HOOK_MODULES = ['changes.mjs', 'rules.mjs', 'shell-writes.mjs', 'standards.mjs'].map((name) => `plugins/agent-bridge/hooks/${name}`)

function copyAssets(): void {
  cpSync('tally/src', 'dist/tally/src', { recursive: true, filter: (path) => statSync(path).isDirectory() || path.endsWith('.sql') })
  for (const path of HOOK_MODULES) cpSync(path, `dist/${path}`)
  for (const name of ['phrase.wav', 'phrase.webm']) cpSync(`src/dictation/${name}`, `dist/src/dictation/${name}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) copyAssets()
