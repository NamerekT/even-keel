import { describe, expect, it } from 'vitest'
import { setupScreenOf } from './setup-screen.js'
import type { SetupStep, SetupView } from './setup.js'
import { textsOf } from './texts.js'

const texts = textsOf('en')
const ALL: SetupStep[] = ['node', 'package', 'service', 'page']
const screen = (view: SetupView) => setupScreenOf(view, texts)
const acts = (view: SetupView) => screen(view).buttons.map(({ act }) => act)

describe('setupScreenOf', () => {
  it('marks each step, and has no buttons while it works', () => {
    const { steps, buttons, failure } = screen({ at: 'steps', steps: ALL, now: 'package', failure: null, output: '' })
    expect(steps.map(({ state }) => state)).toEqual(['done', 'now', 'next', 'next'])
    expect(buttons).toEqual([])
    expect(failure).toBeNull()
  })

  it('does not speak of a setup while it only opens the Even Keel that is here', () => {
    expect(screen({ at: 'steps', steps: ['page'], now: 'page', failure: null, output: '' })).toMatchObject({ title: texts.setup.opening, hint: texts.setup.openingHint, steps: [] })
  })

  it('names the failure in place of the hint and offers to try again first', () => {
    const view: SetupView = { at: 'steps', steps: ALL, now: 'service', failure: 'service', output: 'csc failed' }
    expect(screen(view)).toMatchObject({ hint: null, failure: texts.setup.failure.service, output: 'csc failed' })
    expect(screen(view).steps.map(({ state }) => state)).toEqual(['done', 'done', 'failed', 'next'])
    expect(acts(view)).toEqual(['retry', 'back'])
    expect(acts({ ...view, now: 'node', failure: 'refused' })).toEqual(['retry', 'site', 'back'])
  })

  it('offers to install Node.js only where winget can, its site otherwise', () => {
    expect(acts({ at: 'node', old: null, winget: true })).toEqual(['node', 'back'])
    expect(acts({ at: 'node', old: null, winget: false })).toEqual(['site', 'begin', 'back'])
  })

  it('says which version is there and that the new one takes its place', () => {
    expect(screen({ at: 'node', old: '20.11.0', winget: true })).toMatchObject({ hint: expect.stringContaining('20.11.0'), buttons: [{ label: 'Update Node.js' }, {}] })
  })

  it('never offers to set up over a machine of another hub', () => {
    expect(acts({ at: 'machine', hub: 'box.example.com' })).toEqual(['hub', 'back'])
  })
})
