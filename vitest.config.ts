import { fileURLToPath } from 'node:url'
import { configDefaults, defineConfig } from 'vitest/config'
import { SeededFiles, shufflesFiles } from './scripts/vitest-file-order.js'
import { LastRunReporter } from './scripts/vitest-last-run.js'
import { recycledForks } from './scripts/vitest-recycled-forks.js'
import { excludedEndToEnd, includedTests, isolatedFiles, partOfRun, TESTS } from './scripts/vitest-scope.js'
import { setupFilesByUrl } from './scripts/vitest-setup-files.js'
import { slowRunnerConfig } from './test/slow-runner.js'

// Of 10, 40 and 150 measured in GitHub Actions; a worker that lives through a run gets slower (docs/tests.md).
const FILES_PER_WORKER = 40

export default defineConfig(({ mode }) => {
  const args = process.argv.slice(2)
  const root = fileURLToPath(new URL('.', import.meta.url))
  const { include, exclude } = partOfRun(root, includedTests(TESTS, mode), [...configDefaults.exclude, ...excludedEndToEnd(args, mode)], mode)
  const isolated = isolatedFiles(root, include, exclude)
  // The badge's Worker tests the drawing of this checkout, not the published package (docs/badge.md, "The Worker").
  const resolve = { alias: [{ find: /^even-keel-badge$/, replacement: fileURLToPath(new URL('src/badge/drawing.ts', import.meta.url)) }] }
  const project = {
    setupFiles: ['test/pglite.ts'],
    // Never threads: on Windows they leak the pipes of their children to one another (docs/tests.md, "The unit suite's speed").
    pool: 'forks' as const,
    // Vitest empties every stylesheet by default, `?raw` too; the design test (`web/src/design.test.ts`) reads them raw.
    css: { include: [/\.css\?raw$/] },
    // A hook's time, and on `E2E_SLOW_RUNNER` of the macOS e2e job the timeouts scaled with one retry of a test that timed out (docs/ci/workflows.md, "macOS").
    ...slowRunnerConfig(process.env),
  }
  const sharedSetup = [...project.setupFiles, 'test/shared-worker.ts']
  return {
    test: {
      // The failed tests' names as the last lines and `.temp/vitest-last.json`, beside vitest's own reporters (docs/chain/e2e.md).
      reporters: [...configDefaults.reporters, new LastRunReporter()],
      // The run's own temp folder first: every later setup, worker and child process writes into it (docs/storage.md, "Tests").
      // Only here: a project's own global setup would run again, and the projects inherit what these provide.
      globalSetup: ['test/temp-setup.ts', 'test/git-path.ts', 'test/pglite-template.ts', 'test/browser-engine.ts'],
      // On a 12-core workstation half the cores run `npm test` in 105 s; all of them in 90 s, but then tests that wait on
      // a child process (the SDK executor's socket, the CLI samples, a plugin hook) time out (2026-11-02). A CI runner keeps the default.
      maxWorkers: process.env.CI ? undefined : '50%',
      // `--sequence.shuffle.files`: the macOS night and the hunt for a leak between files (docs/tests.md, "Sharing a worker").
      ...(shufflesFiles(args) ? { sequence: { sequencer: SeededFiles } } : {}),
      // A file that mocks a module or runs on happy-dom, and every end-to-end scenario, in a worker of its own; the rest
      // share workers, which saves a worker's start a file (docs/tests.md, "The unit suite's speed").
      projects: [
        { resolve, test: { ...project, name: 'isolated', include: isolated } },
        { resolve, plugins: [setupFilesByUrl(sharedSetup)], test: { ...project, pool: recycledForks(FILES_PER_WORKER), name: 'shared', include, exclude: [...exclude, ...isolated], isolate: false, setupFiles: sharedSetup } },
      ],
    },
  }
})
