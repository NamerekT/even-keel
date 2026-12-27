import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runGit } from '../git/run.js'
import type { Git } from '../git/types.js'
import { branchHere, CheckoutWatch } from './branch-here.js'

let repo: string

const git = async (...args: string[]) => {
  const result = await runGit(repo, args)
  if (result.code !== 0) throw new Error(`git ${args.join(' ')}: ${result.out}`)
}

beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), 'even-keel-branch-here-'))
  await git('init', '-q', '-b', 'main')
  await git('config', 'user.name', 'John Doe')
  await git('config', 'user.email', 'john@example.com')
  await git('commit', '-q', '--allow-empty', '-m', 'first')
})

afterEach(async () => {
  await rm(repo, { recursive: true, force: true })
})

describe('branchHere', { timeout: 30_000 }, () => {
  /** A watch whose next read of HEAD can be held with what it has read, as one still under way when the folder moves. */
  function watched() {
    let hold: Promise<void> | undefined
    let release = () => {}
    const slow: Git = async (cwd, args) => {
      const held = hold
      hold = undefined
      const result = await runGit(cwd, args)
      await held
      return result
    }
    const watch = new CheckoutWatch({ git: slow, projects: () => ({ p: repo }), changed: () => {} })
    const side = branchHere({
      git: runGit,
      folderOf: () => repo,
      moved: () => {
        const read = watch.check()
        release()
        return read
      },
    })
    const underWay = () => {
      hold = new Promise((resolve) => (release = resolve))
      void watch.check()
    }
    return { watch, side, underWay }
  }

  it('answers a move and its undoing once the folder is read anew, so the facts posted before the answer carry it (BTN-2629)', async () => {
    const { watch, side, underWay } = watched()
    await watch.check()

    underWay()
    const shift = await side.move('p', 'next')
    expect(watch.view().p).toEqual({ branch: 'next' })

    underWay()
    await side.back('p', 'next', shift)
    expect(watch.view().p).toEqual({ branch: 'main' })
  })
})
