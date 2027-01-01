/** A row of the downloads carried by a drag: what it takes with it, how it is read where it is dropped (BTN-2798). */
import { useCallback, useEffect, useRef, useState } from 'react'
import { answerFailure, reach } from '../live/answer.js'
import { MESSAGE_FILES_BYTES, overLimit } from './fileCopy.js'

const CARRIED = 'application/x-even-keel-download'
/** A drag of another site may claim to be ours: only a download of this page is ever read. */
const OURS = '/api/tab/download?'

export interface Carried {
  url: string
  name: string
  size: number
}

export function carryDownload(transfer: Pick<DataTransfer, 'clearData' | 'setData' | 'effectAllowed'>, { url, name, size }: Carried): void {
  // The link's own data would land as an address in a text field or a tab.
  transfer.clearData()
  transfer.setData(CARRIED, JSON.stringify({ url, name, size }))
  // Chromium saves such a drag as a file wherever it is let go outside the browser.
  transfer.setData('DownloadURL', `application/octet-stream:${name.replaceAll(':', '_')}:${new URL(url, location.href).href}`)
  transfer.effectAllowed = 'copy'
}

export const carriesDownload = (types: readonly string[]): boolean => types.includes(CARRIED)

async function read({ url, name, size }: Carried): Promise<File> {
  // Told by the size of the row: a file of a gigabyte is not brought over only to be refused.
  if (size > MESSAGE_FILES_BYTES) throw overLimit([name])
  const response = await reach(url, {})
  if (!response.ok) throw answerFailure(OURS.slice(0, -1), response.status, (await response.json().catch(() => null)) as { notice?: unknown } | null)
  // The service gives every file as bytes of no type; an SVG is not drawn without its own.
  return new File([await response.blob()], name, { type: /\.svg$/i.test(name) ? 'image/svg+xml' : '' })
}

/** The file of a dropped row, read when asked; `null` — the drag carries none. Only a drop may read its data. */
export function carriedDownload(transfer: { types: readonly string[]; getData(type: string): string }): (() => Promise<File>) | null {
  if (!carriesDownload(transfer.types)) return null
  let given: Carried
  try {
    given = JSON.parse(transfer.getData(CARRIED)) as Carried
  } catch {
    return null
  }
  return typeof given.url === 'string' && given.url.startsWith(OURS) ? () => read(given) : null
}

/**
 * `true` from a moment after `begin` until the drag is over: the list a row is carried from gets out of the way of what
 * is under it, and comes back after.
 */
export function useCarriedAway(): [boolean, () => void] {
  const [away, setAway] = useState(false)
  const end = useRef(() => {})
  const begin = useCallback(() => {
    end.current()
    // After the browser has taken its picture of the row: a list hidden at once takes the drag with it.
    const later = setTimeout(() => setAway(true))
    const over = () => end.current()
    // The app's own drag has no end the page hears of: the first move with no button down is after it.
    const moved = (event: PointerEvent) => void (event.buttons === 0 && over())
    const heard = [
      ['dragend', over],
      ['drop', over],
      ['pointerdown', over],
      ['pointermove', moved],
    ] as const
    for (const [type, listener] of heard) window.addEventListener(type, listener as EventListener, true)
    end.current = () => {
      clearTimeout(later)
      for (const [type, listener] of heard) window.removeEventListener(type, listener as EventListener, true)
      end.current = () => {}
      setAway(false)
    }
  }, [])
  useEffect(() => () => end.current(), [])
  return [away, begin]
}
