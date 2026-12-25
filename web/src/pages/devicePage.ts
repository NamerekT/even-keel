import type { DeviceView } from '../../../src/access/view.js'
import { pageOf } from '../ui/pageOf.js'

/** Rows of other devices on one page of "Devices" (BTN-1892). */
export const DEVICE_PAGE = 10

export interface DevicePage {
  /** This browser's row, pinned above every page; null when it has no token in the list. */
  here: DeviceView | null
  rows: DeviceView[]
  /** The page shown, from 0: the one asked, moved back when sign-outs left fewer pages. */
  page: number
  pages: number
}

/** One page of "Devices": this device pinned, the others in the hub's order (the newest sign-in first) cut by ten. */
export function devicePage(devices: DeviceView[], current: string | null, asked: number): DevicePage {
  const here = devices.find((each) => each.id === current) ?? null
  const { items, page, pages } = pageOf(here === null ? devices : devices.filter((each) => each !== here), asked, DEVICE_PAGE)
  return { here, rows: items, page, pages }
}
