import { describe, expect, it } from 'vitest'
import type { EvenKeelState } from '../../../src/state.js'
import { fakeConfig, fakeSettingsCommand } from './fakeConfig.js'
import { fakeRuleFilesCommand } from './fakeRuleFiles.js'

const start = () => ({ config: fakeConfig() }) as EvenKeelState
const set = (state: EvenKeelState, project: string | null, file: string, switches: Record<string, unknown>) =>
  fakeRuleFilesCommand(state, 'rules/set', { project, place: 'user', file, switches })!

describe("the fake's rules files (BTN-2184)", () => {
  it('brings a shared change to every project that does not change the field itself', () => {
    const after = set(start(), null, 'comments.md', { shots: true, strict: true }).config
    expect(after.shared.ruleFiles?.['user:comments.md']).toMatchObject({ shots: true, strict: true })
    expect(after.projects.OPS!.ruleFiles?.['user:comments.md']).toMatchObject({ shots: true, strict: true })
    expect(after.projects.ABC!.ruleFiles?.['user:comments.md']).toMatchObject({ shots: true, strict: false })
  })

  it('takes a project back to the shared value and drops its empty entry', () => {
    const after = set(start(), 'ABC', 'comments.md', { strict: null }).config.projects.ABC!
    expect(after.ownRuleFiles).not.toHaveProperty('user:comments.md')
    expect(after.ruleFiles?.['user:comments.md']?.strict).toBe(true)
  })

  it('keeps the switches when a settings form without them is saved', () => {
    const state = start()
    const { ruleFiles: _, ownRuleFiles: __, ...form } = state.config.projects.ABC!
    const saved = fakeSettingsCommand(state, 'project/settings', { ...form, project: 'ABC' })!.config.projects.ABC!
    expect(saved.ownRuleFiles).toEqual(state.config.projects.ABC!.ownRuleFiles)
    const { ruleFiles: ___, ...shared } = state.config.shared
    expect(fakeSettingsCommand(state, 'settings', shared)!.config.shared.ruleFiles).toEqual(state.config.shared.ruleFiles)
  })
})
