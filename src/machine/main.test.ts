import { describe, expect, it } from 'vitest'
import type { Git } from '../git/types.js'
import { mainMachineDeps } from './main.js'

const RELEASE = 'd'.repeat(40)

describe("the checkout's own main asked for a carry's release commit (EKR-248)", () => {
  const portOf = (inMain: boolean) => {
    const calls: string[] = []
    const git: Git = async (_cwd, args) => {
      calls.push(args.join(' '))
      return { code: inMain ? 0 : 1, out: '' }
    }
    const port = mainMachineDeps({ git, repo: () => '/repo', main: () => 'dev' } as unknown as Parameters<typeof mainMachineDeps>[0])
    return { port, calls }
  }

  it('goes by the commit in the local main, whatever the branches and the remotes have', async () => {
    const { port, calls } = portOf(true)
    expect(await port.merged('ABC', 'XYZ-CARRY', true, RELEASE)).toEqual([RELEASE])
    expect(calls).toEqual([`merge-base --is-ancestor ${RELEASE} refs/heads/dev`])
  })

  it('answers nothing while main has not the commit', async () => {
    expect(await portOf(false).port.merged('ABC', 'XYZ-CARRY', true, RELEASE)).toEqual([])
  })
})
