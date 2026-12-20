import { describe, expect, it } from 'vitest'
import { sdkVersionOf, settingsDeliveryOf } from './release.js'

describe('sdkVersionOf', () => {
  it('pairs the CLI 2.1.N with the SDK 0.3.N', () => {
    expect(sdkVersionOf('2.1.306')).toBe('0.3.306')
    expect(sdkVersionOf(' 2.1.7\n')).toBe('0.3.7')
  })

  it('knows no SDK for another line of the CLI', () => {
    expect(sdkVersionOf('2.2.0')).toBeNull()
    expect(sdkVersionOf('2.1.306-beta')).toBeNull()
    expect(sdkVersionOf('')).toBeNull()
  })
})

describe('settingsDeliveryOf', () => {
  it('hands the settings over stdin to a CLI that reads them there, from 2.1.327 on (BTN-2181)', () => {
    for (const cli of ['2.1.327', '2.1.350', '2.2.0']) expect(settingsDeliveryOf(cli)).toBe('initialize')
  })

  it('keeps them on the command line of an older CLI and of one whose version is not known', () => {
    for (const cli of ['2.1.326', '2.1.99', '2.0.400', null]) expect(settingsDeliveryOf(cli)).toBe('argv')
  })
})
