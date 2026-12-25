import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, it } from 'vitest'
import { launchRunner } from './launch.js'
import type { UpdatePlan } from './runner.js'

const root = mkdtempSync(join(tmpdir(), 'launch-'))
afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))

it('tells of the end of an update process this one outlived (BTN-2439)', async () => {
  const compiled = join(root, 'dist', 'src', 'updates')
  mkdirSync(compiled, { recursive: true })
  // As the real one does: its copy goes with it.
  writeFileSync(join(compiled, 'run.js'), "import { rmSync } from 'node:fs'\nrmSync(import.meta.dirname, { recursive: true, force: true })\nprocess.exit(1)\n")
  await new Promise<void>((resolve, reject) => launchRunner({ root, home: root } as UpdatePlan, reject, resolve))
})
