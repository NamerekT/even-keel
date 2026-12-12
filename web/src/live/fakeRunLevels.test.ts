import { describe, expect, it } from 'vitest'
import { createFakeSource } from './fake.js'
import { fakeLaunchCommand } from './fakeLaunch.js'
import { fakeRunLevelCommand } from './fakeRunLevels.js'

const refused = () => createFakeSource('?delay=0&machines=pooledCommands&machineLaunch=refused').snapshot().state!

describe("the fake's machine launch levels (BTN-2106)", () => {
  it('saves a level and takes back the one of the project alone', () => {
    const saved = fakeRunLevelCommand(refused(), 'machines/run', { machine: 'machine-2', profile: 'deep', account: null })!
    expect(saved.runLevels?.['machine-2']?.own).toEqual({ profile: 'deep', account: null })
    expect(saved.runBlocks).not.toHaveProperty('machine-2')
    const back = fakeRunLevelCommand(saved, 'machines/run', { machine: 'machine-2', project: 'ABC', profile: null, account: null })!
    expect(back.runLevels?.['machine-2']).toEqual({ own: { profile: 'deep', account: null }, projects: {} })
  })

  it('moves the levels of a removed profile to its replacement', () => {
    const after = fakeLaunchCommand(refused(), 'launch/remove', { id: 'sol', by: 'main' })!
    expect(after.runLevels?.['machine-2']?.own?.profile).toBe('main')
    expect(after.runLevels?.['machine-1']?.own?.profile).toBe('quick')
  })
})
