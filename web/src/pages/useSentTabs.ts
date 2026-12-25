import { useEffect, useMemo } from 'react'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { fileKind, type ChatFilesState } from './feedFiles.js'
import { isOpened, isWhole, sentAs } from './openedFiles.js'
import type { TranscriptMedia } from './transcriptMedia.js'
import type { ChatPanelState } from './useChatPanel.js'

interface Feed {
  session: string
  /** `null` — the feed is still being read. */
  lines: readonly FeedLine[] | null
  media: Pick<TranscriptMedia, 'items' | 'byFile'>
  files: Pick<ChatFilesState, 'sent'>
}

/**
 * A file the person opened from their device becomes the chat's own once it is sent (BTN-2382): its tab is told what the
 * feed calls it, so a press on it in the feed goes to that tab and a reload keeps it.
 */
export function useSentTabs(panel: Pick<ChatPanelState, 'tabs' | 'tell'>, { session, lines, media, files }: Feed): void {
  const named = useMemo(() => (lines ?? []).flatMap((line) => line.files ?? []), [lines])
  useEffect(() => {
    if (session === '' || lines === null) return
    for (const tab of panel.tabs) {
      if (!isOpened(tab.ref)) continue
      const name = sentAs(tab.ref, session, named)
      if (name === null) continue
      const id = `${tab.kind}:${tab.ref}`
      if (tab.kind !== 'media') {
        const { ref, path } = files.sent(name)
        // The session's browser is asked for an HTML by its path (`FileHintBand`).
        if (fileKind(name) === 'html' && !isWhole(path)) continue
        panel.tell(id, { title: tab.title, file: { ref, path } })
        continue
      }
      const place = media.byFile.get(name)
      const item = place === undefined ? undefined : media.items[place]
      const known = tab.media?.[0]
      if (item?.tab === undefined || (known?.ref === item.tab.ref && known.from === item.tab.from)) continue
      panel.tell(id, { title: tab.title, media: [{ kind: item.kind, name: item.name, ...item.tab }] })
    }
  }, [session, lines, named, panel.tabs, media, files])
}
