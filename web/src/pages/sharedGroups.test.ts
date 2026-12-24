import { describe, expect, it } from 'vitest'
import { GROUPS, SECTIONS } from './sharedGroups.js'

describe('the sections of the shared settings menu', () => {
  it('hold every group once, in the menu order', () => {
    expect(SECTIONS.flatMap((section) => section.groups)).toEqual(GROUPS.map((group) => group.id))
  })

  it('put the connections first and the hub last', () => {
    expect(SECTIONS.map((section) => section.id)).toEqual(['connections', 'work', 'alerts', 'hub'])
    expect(SECTIONS[0].groups).toEqual(['trackers', 'models', 'launch', 'packages', 'machines', 'dictation'])
  })
})
