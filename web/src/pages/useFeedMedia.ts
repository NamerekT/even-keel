/** The files and pictures of the chat window's feed, the calls they come with, and the picture on view. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../i18n/index.js'
import type { LiveActions } from '../live/actions.js'
import type { CallSource } from './CallBody.js'
import { sentFile, sharedFile, type ChatFilesState } from './feedFiles.js'
import { fileName } from './feedLine.js'
import { transcriptMedia } from './transcriptMedia.js'
import type { TranscriptFeed } from './useTranscriptFeed.js'

export function useFeedMedia(actions: LiveActions, { source, workdir, all, localPictures }: TranscriptFeed, live: boolean) {
  // The live hook gives new functions on every state event; the feed's addresses must not change with them.
  const urls = useRef(actions)
  urls.current = actions
  // The picture on view by its key in `media.keys`, not its place: the list is built again as the message is delivered.
  const [viewing, setViewing] = useState<string | null>(null)
  const holderOf = useCallback((key: string) => source.earlier.get(key) ?? source.session, [source])
  const calls = useMemo<CallSource>(() => ({ load: (tool, query) => urls.current.call(holderOf(tool), tool, query), workdir, live }), [holderOf, workdir, live])
  const shared = useCallback((tool: string, index: number) => urls.current.sharedUrl(holderOf(tool), tool, index), [holderOf])
  const files = useMemo<Omit<ChatFilesState, 'open'>>(() => {
    const addresses = { sharedUrl: urls.current.sharedUrl, sentFileUrl: urls.current.sentFileUrl }
    return {
      shared: (share, tool, index) => sharedFile(share, tool, index, holderOf(tool), addresses),
      sent: (path) => sentFile(path, holderOf(fileName(path)), addresses),
    }
  }, [holderOf])
  const media = useMemo(
    () =>
      transcriptMedia(
        all ?? [],
        { image: (tool, index) => urls.current.imageUrl(holderOf(tool), tool, index), file: (name) => urls.current.sentFileUrl(holderOf(name), name), shared, local: localPictures.get, holder: holderOf },
        t.session.chat.picture,
      ),
    [all, holderOf, shared, localPictures],
  )
  const viewed = viewing === null ? -1 : media.keys.indexOf(viewing)
  const mediaKeys = useRef(media.keys)
  mediaKeys.current = media.keys
  const view = useCallback((place: number) => setViewing(mediaKeys.current[place] ?? null), [])
  const closeViewer = () => setViewing(null)
  return { calls, shared, files, media, viewing, viewed, view, closeViewer }
}

/** The viewer closes by itself only when its picture left the chat, not while the feed is being read again. */
export function useViewerGone({ viewing, viewed, closeViewer }: ReturnType<typeof useFeedMedia>, all: TranscriptFeed['all']): void {
  useEffect(() => {
    if (viewing !== null && all != null && viewed < 0) closeViewer()
  }, [viewing, all, viewed])
}
