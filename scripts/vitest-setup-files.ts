import type { Plugin } from 'vite'

/**
 * Keeps the setup files running before every test file of a shared worker in `vitest related` and `--changed` too
 * (docs/tests.md, "The unit suite's speed"). To find the affected tests vitest (5.0.5, the same in 5.1.2) loads the
 * setup files by their absolute path, and that path becomes their URL in Vite's graph; a worker looks for `/test/x.ts` to run
 * the file anew, does not find it and keeps the first run. So the URL a worker asks for is entered first.
 *
 * @param files the `setupFiles` of the project, relative to its root
 */
export function setupFilesByUrl(files: readonly string[]): Plugin {
  return {
    name: 'even-keel:setup-files-by-url',
    async configureServer(server) {
      for (const { moduleGraph } of Object.values(server.environments)) {
        for (const file of files) await moduleGraph.ensureEntryFromUrl(`/${file}`)
      }
    },
  }
}
