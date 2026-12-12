import { describe, expect, it } from 'vitest'
import { NoticeError } from '../notice/notice.js'
import { freeName, NO_PROFILE, overProfile, profileFieldsOf, profilesOf, type ProfileFields } from './profiles.js'

const isNotice = (code: string) => expect.objectContaining({ notice: expect.objectContaining({ code }) }) as unknown as NoticeError
const fields = (own: Partial<ProfileFields>): ProfileFields => ({ ...NO_PROFILE, ...own })

describe('overProfile', () => {
  const hub = fields({ provider: 'claude', model: 'opus', effort: 'high', window: 400_000, prompt: 'You are Opus.' })

  it('is the level above where the level has no profile or an empty one', () => {
    expect(overProfile(undefined, hub)).toEqual(hub)
    expect(overProfile(NO_PROFILE, hub)).toEqual(hub)
  })

  it('takes the effort from above and neither the window nor the prompt written for another model', () => {
    expect(overProfile(fields({ provider: 'claude', model: 'sonnet' }), hub)).toEqual(fields({ provider: 'claude', model: 'sonnet', effort: 'high' }))
  })

  it('takes a CLI default for a model of its own', () => {
    expect(overProfile(fields({ provider: 'codex' }), hub)).toEqual(fields({ provider: 'codex', effort: 'high' }))
  })

  it('keeps the model, the window and the prompt of above under a level that changes only one field', () => {
    expect(overProfile(fields({ effort: 'max' }), hub)).toEqual({ ...hub, effort: 'max' })
    expect(overProfile(fields({ window: 200_000 }), hub)).toEqual({ ...hub, window: 200_000 })
    expect(overProfile(fields({ prompt: 'Be brief.' }), hub)).toEqual({ ...hub, prompt: 'Be brief.' })
  })

  it('gives the same whether the two upper levels are joined first or not', () => {
    const levels = [fields({ effort: 'low' }), fields({ provider: 'codex', window: 100_000 }), fields({ prompt: 'P' }), NO_PROFILE]
    for (const task of levels) for (const project of levels) {
      const joined = overProfile(task, overProfile(project, hub))
      expect(overProfile(overProfile(task, project), hub)).toEqual(joined)
    }
  })
})

describe('profileFieldsOf', () => {
  it('trims the fields and reads a blank one as none', () => {
    expect(profileFieldsOf({ provider: ' Codex ', model: ' gpt-6.1-sol ', effort: 'HIGH', window: 250_000, prompt: '  ' })).toEqual(
      fields({ provider: 'codex', model: 'gpt-6.1-sol', effort: 'high', window: 250_000 }),
    )
  })

  it('refuses what no agent takes', () => {
    expect(() => profileFieldsOf({ provider: 'nobody' })).toThrow(isNotice('run.unknownProvider'))
    expect(() => profileFieldsOf({ model: 'opus' })).toThrow(isNotice('run.modelWithoutProvider'))
    expect(() => profileFieldsOf({ provider: 'codex', effort: 'max' })).toThrow(isNotice('run.unknownEffort'))
    expect(() => profileFieldsOf({ window: 0 })).toThrow(isNotice('profile.window'))
    expect(() => profileFieldsOf({ window: '200' })).toThrow(isNotice('profile.window'))
    expect(() => profileFieldsOf({ prompt: 'Take {{task}}' })).toThrow(isNotice('profile.placeholder'))
  })
})

describe('profilesOf', () => {
  const opus = { id: 'one', name: 'Opus', provider: 'claude', model: 'opus' }

  it('reads the stored list with every field', () => {
    expect(profilesOf([opus])).toEqual([{ id: 'one', name: 'Opus', ...fields({ provider: 'claude', model: 'opus' }) }])
  })

  it('refuses a name or an id twice, and a profile without them', () => {
    expect(() => profilesOf([opus, { ...opus, id: 'two', name: ' opus ' }])).toThrow(isNotice('profile.nameTaken'))
    expect(() => profilesOf([opus, { ...opus, name: 'Other' }])).toThrow(isNotice('config.profiles'))
    expect(() => profilesOf([{ ...opus, name: ' ' }])).toThrow(isNotice('profile.name'))
    expect(() => profilesOf({})).toThrow(isNotice('config.profiles'))
  })
})

it('counts a taken name on', () => {
  expect(freeName([{ name: 'Opus' }, { name: 'opus 2' }], 'Opus')).toBe('Opus 3')
  expect(freeName([], 'Opus')).toBe('Opus')
})
