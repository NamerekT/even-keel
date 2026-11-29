import type { DeviceView } from '../../../src/access/view.js'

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
  const others = here === null ? devices : devices.filter((each) => each !== here)
  const pages = Math.max(1, Math.ceil(others.length / DEVICE_PAGE))
  const page = Math.min(Math.max(asked, 0), pages - 1)
  return { here, rows: others.slice(page * DEVICE_PAGE, (page + 1) * DEVICE_PAGE), page, pages }
}
