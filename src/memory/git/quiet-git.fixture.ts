import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll } from 'vitest'

/**
 * Every git process of the file's tests, `MemorySync`'s own and a bare repository's `receive-pack` too, runs without
 * auto maintenance: after each commit, fetch and push git would start one more process only to find nothing to do, a
 * third of a memory test's processes (BTN-1836). A global configuration of its own, the person's own included first,
 * since a push to a path drops the `GIT_CONFIG_*` of the command line before it starts `receive-pack`.
 */
export function quietGit(): void {
  let saved: string | undefined
  let folder: string
  beforeAll(() => {
    saved = process.env.GIT_CONFIG_GLOBAL
    folder = mkdtempSync(join(tmpdir(), 'even-keel-quiet-git-'))
    const own = saved !== undefined ? [saved] : [join(homedir(), '.gitconfig'), join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'git', 'config')]
    const includes = own.map((path) => `\tpath = "${path.replace(/\\/g, '/').replace(/"/g, '\\"')}"\n`).join('')
    const file = join(folder, 'gitconfig')
    writeFileSync(file, `[include]\n${includes}[maintenance]\n\tauto = false\n[gc]\n\tauto = 0\n[receive]\n\tautogc = false\n`)
    process.env.GIT_CONFIG_GLOBAL = file
  })
  afterAll(() => {
    if (saved === undefined) delete process.env.GIT_CONFIG_GLOBAL
    else process.env.GIT_CONFIG_GLOBAL = saved
    rmSync(folder, { recursive: true, force: true })
  })
}
