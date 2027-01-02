import { describe, expect, it } from 'vitest'
import type { DeviceView } from '../../../src/access/view.js'
import { devicePage } from './devicePage.js'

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
  it('cuts the devices into pages in the order given, the newest first, and says where the page stands', () => {
    const devices = devicesOf(40)
    const first = devicePage(devices, null, 0, 16)
    expect(first).toMatchObject({ here: null, page: 0, pages: 3, from: 1, to: 16, total: 40 })
    expect(ids(first.rows)).toEqual(ids(devices.slice(0, 16)))
    expect(ids(devicePage(devices, null, 2, 16).rows)).toEqual(ids(devices.slice(32)))
  })

  it('pins this device above every page and pages the others, so it is never on a page of its own', () => {
    const devices = devicesOf(33)
    const here = devices[17]!
    const first = devicePage(devices, here.id, 0, 16)
    expect(first.here?.id).toBe(here.id)
    expect(first).toMatchObject({ pages: 2, total: 32 })
    expect(first.rows).toHaveLength(16)
    expect(ids(first.rows)).not.toContain(here.id)
    const second = devicePage(devices, here.id, 1, 16)
    expect(second.here?.id).toBe(here.id)
    expect(ids(second.rows)).toEqual(ids(devices.slice(16).filter((each) => each !== here)))
  })

  it('keeps one page for a page of others and this device, and none for an empty list', () => {
    expect(devicePage(devicesOf(17), 'dev-0', 0, 16)).toMatchObject({ pages: 1, total: 16 })
    expect(devicePage([], null, 0, 16)).toMatchObject({ here: null, rows: [], page: 0, pages: 1, total: 0 })
  })

  it('a current id not in the list pins nothing', () => {
    expect(devicePage(devicesOf(3), 'gone', 0, 16).here).toBeNull()
  })

  it('moves back to the last page when sign-outs took the page shown', () => {
    const page = devicePage(devicesOf(18), null, 4, 16)
    expect(page.page).toBe(1)
    expect(ids(page.rows)).toEqual(['dev-16', 'dev-17'])
    expect(devicePage(devicesOf(18), null, -1, 16).page).toBe(0)
  })
})
