import { directGitPath } from '../src/updates/git-binary.js'

/**
 * Tests start `git` by name in some 50 files: on Windows the run's `PATH` leads to the real `git.exe`, not the wrapper
 * that starts a second process (BTN-2546). A global setup: the workers take `process.env` when the pool starts.
 */
export default function setup(): void {
  if (process.platform !== 'win32') return
  const path = directGitPath(process.env)
  if (path !== null) process.env.PATH = path
  // The real git does not find `sh` with `MSYSTEM` set and no `usr\bin` in `PATH` (`gitLaunch`).
  if (!/[\\/]usr[\\/]bin[\\/]?(;|$)/i.test(process.env.PATH ?? '')) delete process.env.MSYSTEM
}
