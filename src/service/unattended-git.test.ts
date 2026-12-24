import { describe, expect, it } from 'vitest'
import type { EvenKeelConfig } from '../config.js'
import { unattendedGitOf } from './unattended-git.js'

const configOf = (settings: Record<string, unknown>) => ({ settings: { p1: settings } }) as unknown as Pick<EvenKeelConfig, 'settings'>

describe('unattendedGitOf (BTN-2406)', () => {
  it("takes the project's main branch and its PR mode", () => {
    expect(unattendedGitOf(configOf({ branch: 'dev', pullRequests: true }), 'p1', 'ABC-1')).toEqual({ main: 'dev', pullRequests: true })
    expect(unattendedGitOf(configOf({ branch: 'dev', pullRequests: false }), 'p1', 'ABC-1')).toEqual({ main: 'dev', pullRequests: false })
  })

  it('falls back to the default branch without a project or its settings', () => {
    expect(unattendedGitOf(configOf({}), undefined, 'ABC-1')).toEqual({ main: 'main', pullRequests: false })
    expect(unattendedGitOf(configOf({}), 'p2', 'ABC-1')).toEqual({ main: 'main', pullRequests: false })
  })

  it('is nothing for a project without git', () => {
    expect(unattendedGitOf(configOf({ git: false }), 'p1', 'ABC-1')).toBeNull()
  })

  it('leaves the merge to a fix and a carry in PR mode too: they land without a pull request', () => {
    const config = configOf({ branch: 'dev', pullRequests: true })
    for (const task of ['ABC-FIX', 'ABC-CARRY']) {
      expect(unattendedGitOf(config, 'p1', task)).toEqual({ main: 'dev', pullRequests: false })
    }
  })
})
