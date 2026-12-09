import { afterAll, describe, expect, it } from 'vitest'
import { setLanguage } from '../i18n/index.js'
import { machineOptions } from './machineOptions.js'

setLanguage('ru')
afterAll(() => setLanguage('en'))

const REVOKED_NOV_18 = new Date(2026, 10, 18, 12).getTime()
const REVOKED_NOV_2 = new Date(2026, 10, 2, 12).getTime()
const state = {
  machineNames: { old: 'Desk', hub: 'Hub', older: 'Desk', laptop: 'Laptop', never: 'Never joined' },
  liveMachines: ['hub', 'laptop'],
  machineRevoked: { old: REVOKED_NOV_18, older: REVOKED_NOV_2 },
}
const now = new Date(2026, 11, 9)
const plain = (options: ReturnType<typeof machineOptions>) => options.map(({ value, label, keywords }) => [value, label, keywords])

describe('machineOptions (BTN-2047)', () => {
  it('lists the live machines first in their order, then the revoked ones with sessions in the period, the latest revoked first', () => {
    expect(plain(machineOptions(state, ['older', 'old', 'hub'], undefined, now))).toEqual([
      ['hub', 'Hub', undefined],
      ['laptop', 'Laptop', undefined],
      ['old', 'Desk', 'отозвана 18 нояб'],
      ['older', 'Desk', 'отозвана 2 нояб'],
    ])
  })

  it('leaves out a gone machine without sessions in the period, and one the hub has no name for', () => {
    expect(plain(machineOptions(state, ['stranger'], undefined, now)).map(([value]) => value)).toEqual(['hub', 'laptop'])
    expect(plain(machineOptions(state, undefined, undefined, now)).map(([value]) => value)).toEqual(['hub', 'laptop'])
  })

  it('keeps the picked machine of the address shown though it would be left out', () => {
    expect(plain(machineOptions(state, [], 'old', now)).at(-1)).toEqual(['old', 'Desk', 'отозвана 18 нояб'])
    expect(plain(machineOptions(state, [], 'stranger', now)).at(-1)).toEqual(['stranger', 'stranger', undefined])
    expect(machineOptions(state, [], 'hub', now)).toHaveLength(2)
  })

  it('names the year of a revoke in another year', () => {
    expect(plain(machineOptions(state, ['old'], undefined, new Date(2027, 0, 5))).at(-1)?.[2]).toBe('отозвана 18 нояб 2026')
  })

  it('takes every named machine as live from an older service', () => {
    expect(plain(machineOptions({ machineNames: { a: 'A', b: 'B' } }, undefined, undefined, now)).map(([value]) => value)).toEqual(['a', 'b'])
  })
})
