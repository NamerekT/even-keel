/** The pictures and videos of the feed as tabs of the chat's side panel (BTN-2387). */
import { createContext } from 'react'
import { t } from '../i18n/index.js'
import type { ChatTab } from './chatTabs.js'
import { fileUrl, parseFileRef, type FileUrls } from './feedFiles.js'
import type { Media } from './MediaViewer.js'

/** What the feed holds now, whose addresses go before those a tab remembers; `null` — it is still being read. */
export const ChatMedia = createContext<Media[] | null>(null)

/** One picture as a tab of its own, a folded group as one tab; `null` — none of them can be opened again. */
export function mediaTab(items: Media[]): ChatTab | null {
  const media = items.flatMap(({ kind, name, tab }) => (tab === undefined ? [] : [{ kind, name, ...tab }]))
  const first = media[0]
  if (first === undefined) return null
  if (media.length === 1) return { kind: 'media', ref: first.ref, title: first.name, media }
  return { kind: 'media', ref: `group/${first.ref}`, title: t.session.chat.beside.pictures(media.length), media }
}

const IMAGE = 'image'

/** The `from` of a picture a call returned; that of a file is its `fileRef`. */
export const imageFrom = (session: string, tool: string, index: number): string => [IMAGE, session, tool, String(index)].map(encodeURIComponent).join('/')

export interface MediaAddresses extends FileUrls {
  imageUrl(session: string, tool: string, index: number): string
}

/** The service's address of what a tab remembers, by its `from`; `null` — not one this page wrote. */
export function mediaUrl(from: string, urls: MediaAddresses): string | null {
  if (!from.startsWith(`${IMAGE}/`)) {
    const source = parseFileRef(from)
    return source === null ? null : fileUrl(source, urls)
  }
  try {
    const [, session, tool, index, ...rest] = from.split('/').map(decodeURIComponent)
    return tool === undefined || rest.length > 0 || !/^\d+$/.test(index ?? '') ? null : urls.imageUrl(session!, tool, Number(index))
  } catch {
    return null
  }
}

/** The focus goes to the picture just opened beside the chat, once its tab is drawn: its keys work at once. */
export function focusMedia(within: HTMLElement | null): void {
  requestAnimationFrame(() => within?.querySelector<HTMLElement>('.side-panel .media-tab')?.focus({ preventScroll: true }))
}
