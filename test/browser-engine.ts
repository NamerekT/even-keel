import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { TestProject } from 'vitest/node'
import { needsBrowser } from '../scripts/vitest-scope.js'
import { browsersDir } from '../src/browser/engine.fixture.js'
import { engineIn } from '../src/browser/engine.js'

const INSTALL_TIMEOUT_MS = 10 * 60_000

export interface EnginePrep {
  env: NodeJS.ProcessEnv
  /** The test files the run takes. */
  files: readonly string[]
  installed?: () => boolean
  install?: () => void
  log?: (line: string) => void
}

/**
 * Brings the tests' Chromium to a CI runner that lacks it, when the run has a browser test. A nightly workflow is read
 * from the default branch while it checks out `dev`, so a step `dev` added to it does not run there (docs/ci/workflows.md,
 * "The nights"). A developer's machine gets nothing: its browser tests are skipped.
 */
export function prepareEngine({ env, files, installed = isInstalled, install = installEngine, log = console.warn }: EnginePrep): void {
  if (env.GITHUB_ACTIONS !== 'true') return
  if (!files.some((file) => needsBrowser(readFileSync(file, 'utf8'))) || installed()) return
  log('no Chromium for the browser tests: installing it')
  try {
    install()
  } catch (error) {
    log(`Chromium was not installed, the browser tests will fail: ${(error as Error).message}`)
  }
}

/** A global setup: once a run, before any worker asks for the engine. */
export default function setup(project?: TestProject): void {
  prepareEngine({ env: process.env, files: project?.vitest.state.getPaths() ?? [] })
}

function isInstalled(): boolean {
  return engineIn(browsersDir()) !== undefined
}

function installEngine(): void {
  const cli = join(dirname(createRequire(import.meta.url).resolve('playwright-core/package.json')), 'cli.js')
  execFileSync(process.execPath, [cli, 'install', 'chromium', '--no-shell', '--no-progress'], { stdio: 'inherit', timeout: INSTALL_TIMEOUT_MS })
}
