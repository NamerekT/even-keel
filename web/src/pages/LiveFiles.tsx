import { useRef, useState } from 'react'
import type { FileAsk, SavedFile } from '../../../src/browser/live.js'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import { say, t } from '../i18n/index.js'
import { Tipped } from '../ui/Tipped.js'
import { DownloadLine } from './ShareCard.js'

/** The page waits for files, as after a press on its upload button: the person's own are chosen here (BTN-2211). */
export function FileAskCard({ ask, onGive }: { ask: FileAsk; onGive: (files: File[]) => Promise<void> }) {
  const words = t.session.chat.live
  const picker = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<Notice | null>(null)
  const title = words.ask(ask.multiple)
  const give = async (files: File[]) => {
    setBusy(true)
    setFailure(null)
    try {
      await onGive(files)
    } catch (error) {
      setFailure(noticeOf(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className={`permission${busy ? ' permission--off' : ''}`} role="group" aria-label={title}>
      <div className="permission__head">{title}</div>
      {failure !== null && (
        <div className="secret-ask__error" role="alert">
          {say(failure)}
        </div>
      )}
      <div className="permission__actions">
        <button type="button" className="button" disabled={busy} onClick={() => void give([])}>
          {t.common.cancel}
        </button>
        <button type="button" className="button button--primary" disabled={busy} aria-busy={busy || undefined} onClick={() => picker.current?.click()}>
          {words.choose}
        </button>
      </div>
      <input
        ref={picker}
        type="file"
        hidden
        multiple={ask.multiple}
        accept={ask.accept === '' ? undefined : ask.accept}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])]
          // The same file chosen after a failure is a change too.
          event.target.value = ''
          if (files.length > 0) void give(files)
        }}
      />
    </div>
  )
}

/** What the page gave to be saved, the newest first; nothing while there is none. */
export function SavedFiles({ files, session, tab }: { files: readonly SavedFile[]; session: string; tab: string }) {
  const words = t.session.chat.live
  if (files.length === 0) return null
  return (
    <div className="live-saved">
      <span className="live-saved__title">{words.saved(files.length)}</span>
      <ul className="live-saved__files">
        {files.toReversed().map(({ id, name, failed }) => (
          <li key={id}>
            {failed === undefined ? (
              <DownloadLine name={name} url={`/api/tab/download?${new URLSearchParams({ session, tab, file: id })}`} />
            ) : (
              <Tipped inline focusable align="start" className="file-line" tip={words.notSaved[failed]}>
                <span aria-hidden="true">⊘</span>
                <span className="file-line__name file-line__name--gone">{name}</span>
              </Tipped>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
