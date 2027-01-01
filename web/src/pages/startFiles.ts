/** The chat's files on the start screen of its side panel (BTN-2382), and what the screen needs of the chat's window. */
import { createContext } from 'react'
import type { Notice } from '../../../src/notice/notice.js'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { mediaTab } from './chatMedia.js'
import type { ChatTab } from './chatTabs.js'
import type { ChatFile, ChatFilesState } from './feedFiles.js'
import type { Media } from './MediaViewer.js'
import { failedTools } from './toolGroups.js'
import type { TranscriptMedia } from './transcriptMedia.js'
import type { Attached } from './useChatDraft.js'

export interface PanelStartState {
  lines: readonly FeedLine[]
  media: Pick<TranscriptMedia, 'items' | 'byFile' | 'byShare'>
  files: Pick<ChatFilesState, 'shared' | 'sent'>
  /** Puts files of the person's device into the message field. */
  attach: (files: File[]) => Promise<Attached>
  /** A file that did not come to the field is said over it. */
  refuse: (failure: Notice) => void
  /** The chat's own choice of packages over its project's. */
  packages?: Record<string, boolean>
}

/** `null` — a window whose panel has no start screen. */
export const PanelStartContext = createContext<PanelStartState | null>(null)

/** A picture or a video opens as its `tab`, any other file by `file`. */
export type StartFile = { key: string; name: string } & ({ kind: Media['kind']; tab: ChatTab } | { kind: 'file'; file: ChatFile })

const isFolder = (path: string): boolean => /[\\/]$/.test(path)
const keyOf = (path: string): string => path.replaceAll('\\', '/').toLowerCase()

/** What the person and the sessions sent in this chat, the newest first, each file once; no picture a call merely returned. */
export function startFiles({ lines, media, files }: Pick<PanelStartState, 'lines' | 'media' | 'files'>): StartFile[] {
  const failed = failedTools([...lines])
  const found = new Map<string, StartFile>()
  const add = (file: ChatFile, place: number | undefined) => {
    const key = keyOf(file.path)
    if (found.has(key)) return
    if (place === undefined) return void found.set(key, { key, name: file.name, kind: 'file', file })
    const item = media.items[place]!
    const tab = mediaTab([item])
    if (tab !== null) found.set(key, { key, name: item.name, kind: item.kind, tab })
  }
  for (const line of lines.toReversed()) {
    const { share, tool } = line
    if (share !== undefined && tool !== undefined && !failed.has(tool)) {
      share.files.forEach((path, index) => {
        if (!isFolder(path)) add(files.shared(share, tool, index), media.byShare.get(`${tool}/${index}`))
      })
    }
    for (const path of line.files ?? []) if (!isFolder(path)) add(files.sent(path), media.byFile.get(path))
  }
  return [...found.values()]
}
