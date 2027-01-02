import type { DeviceView } from '../../../src/access/view.js'
import { pageOf } from '../ui/pageOf.js'

export interface DevicePage {
  /** This browser's row, pinned above every page; null when it has no token in the list. */
  here: DeviceView | null
  rows: DeviceView[]
  /** The page shown, from 0: the one asked, moved back when sign-outs left fewer pages. */
  page: number
  pages: number
  /** The places of the first and the last of `rows` among the others, from 1, and how many the others are. */
  from: number
  to: number
  total: number
}

/** One page of "Devices" (BTN-1892): this device pinned, the others in the hub's order (the newest sign-in first) cut into pages. */
export function devicePage(devices: DeviceView[], current: string | null, asked: number, size: number): DevicePage {
  const here = devices.find((each) => each.id === current) ?? null
  const others = here === null ? devices : devices.filter((each) => each !== here)
  const { items, page, pages, from, to } = pageOf(others, asked, size)
  return { here, rows: items, page, pages, from, to, total: others.length }
}
