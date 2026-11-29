import { describe, expect, it } from 'vitest'
import type { DeviceView } from '../../../src/access/view.js'
import { DEVICE_PAGE, devicePage } from './devicePage.js'

function devicesOf(count: number): DeviceView[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `dev-${index}`,
    device: 'Safari on Windows',
    createdAt: new Date(Date.UTC(2026, 10, 29) - index * 60_000).toISOString(),
    seenAt: null,
    seenFrom: '192.0.2.1',
    byKey: true,
    passkeyHost: null,
    byInvite: false,
  }))
}

const ids = (rows: DeviceView[]) => rows.map((each) => each.id)

describe('devicePage (BTN-1892)', () => {
  it('cuts the devices into pages of ten in the order given, the newest first', () => {
    const devices = devicesOf(25)
    const first = devicePage(devices, null, 0)
    expect(first).toMatchObject({ here: null, page: 0, pages: 3 })
    expect(ids(first.rows)).toEqual(ids(devices.slice(0, DEVICE_PAGE)))
    expect(ids(devicePage(devices, null, 2).rows)).toEqual(ids(devices.slice(20)))
  })

  it('pins this device above every page and pages the others, so it is never on a page of its own', () => {
    const devices = devicesOf(21)
    const here = devices[17]!
    const first = devicePage(devices, here.id, 0)
    expect(first.here?.id).toBe(here.id)
    expect(first.pages).toBe(2)
    expect(first.rows).toHaveLength(DEVICE_PAGE)
    expect(ids(first.rows)).not.toContain(here.id)
    const second = devicePage(devices, here.id, 1)
    expect(second.here?.id).toBe(here.id)
    expect(ids(second.rows)).toEqual(ids(devices.slice(10).filter((each) => each !== here)))
  })

  it('keeps one page for ten others and this device, and none for an empty list', () => {
    expect(devicePage(devicesOf(11), 'dev-0', 0)).toMatchObject({ pages: 1 })
    expect(devicePage([], null, 0)).toEqual({ here: null, rows: [], page: 0, pages: 1 })
  })

  it('a current id not in the list pins nothing', () => {
    expect(devicePage(devicesOf(3), 'gone', 0).here).toBeNull()
  })

  it('moves back to the last page when sign-outs took the page shown', () => {
    const page = devicePage(devicesOf(12), null, 4)
    expect(page.page).toBe(1)
    expect(ids(page.rows)).toEqual(['dev-10', 'dev-11'])
    expect(devicePage(devicesOf(12), null, -1).page).toBe(0)
  })
})
