import { useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import type { AppDownloadNews } from '../desktop/bridge.js'
import { appDownloads, folderName, useAppDownloads, useDownloadNews } from '../desktop/downloads.js'
import { t } from '../i18n/index.js'
import { Toast, ToastPresence, ToastStack, useToastTimer } from '../ui/Toast.js'
import { onWindowsChange, topWindow } from '../ui/windowStack.js'

const TOAST_MS = 8_000
/** The longest a `setTimeout` takes. */
const NEVER_MS = 2 ** 31 - 1

/** What the desktop app says of a file it saved or could not (`docs/desktop/tabs.md`). */
export function DownloadToast() {
  const [news, setNews] = useState<AppDownloadNews | null>(null)
  useDownloadNews(setNews)
  // A file is mostly taken in a modal window, the chat: the page's corner lies under it and takes no press.
  const over = useSyncExternalStore(onWindowsChange, topWindow)
  const toast = <ToastPresence>{news !== null && <NewsToast key={`${news.id}:${news.what}`} news={news} close={() => setNews(null)} />}</ToastPresence>
  return over === null ? toast : createPortal(<ToastStack>{toast}</ToastStack>, over)
}

function NewsToast({ news, close }: { news: AppDownloadNews; close: () => void }) {
  const text = t.session.chat.live.downloads
  const app = useAppDownloads()
  const [lost, setLost] = useState(false)
  const folder = app === null ? text.systemFolder : folderName(app)
  // The list of a tab's file asks it there; a link of the page has no list.
  const asking = app?.ask === true && news.from === 'page' && news.what === 'saved'
  // The clock runs whether its bar is shown or not: a question waits on one that never ends.
  const timer = useToastTimer(asking ? NEVER_MS : TOAST_MS, close)
  const body = lost ? text.movedAway : news.what === 'saved' ? (news.missing ? text.missing(folder) : text.savedTo(folder)) : text[news.what]
  const stay = () => {
    appDownloads()?.stay()
    close()
  }
  const actions =
    news.what === 'saved' && !lost
      ? [
          { label: text.show, onClick: () => void appDownloads()?.show(news.id).then((found) => found || setLost(true)) },
          ...(asking
            ? [
                { label: text.keep(folder), onClick: stay },
                { label: text.choose, onClick: () => appDownloads()?.choose() },
              ]
            : []),
        ]
      : []
  return <Toast source={text.title} title={news.name} body={body} actions={actions} close={{ label: t.common.close, onClick: asking ? stay : close }} {...(!asking && { timer })} />
}
