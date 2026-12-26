import { useRef, useState } from 'react'
import type { FileAsk } from '../../../src/browser/live.js'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import { say, t } from '../i18n/index.js'

/** The page waits for files, as after a press on its upload button: the person's own are chosen here (BTN-2211). */
export function FileAskCard({ ask, onGive }: { ask: FileAsk; onGive: (files: File[]) => Promise<void> }) {
  const words = t.session.chat.live
  const picker = useRef<HTMLInputElement>(null)
  // The choice comes from the browser's window, not from a press, so which button spins is kept here.
  const [sending, setSending] = useState<'files' | 'none' | null>(null)
  const busy = sending !== null
  const [failure, setFailure] = useState<Notice | null>(null)
  const title = words.ask(ask.multiple)
  const give = async (files: File[]) => {
    setSending(files.length > 0 ? 'files' : 'none')
    setFailure(null)
    try {
      await onGive(files)
    } catch (error) {
      setFailure(noticeOf(error))
    } finally {
      setSending(null)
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
        <button type="button" className="button" disabled={busy} aria-busy={sending === 'none' || undefined} onClick={() => void give([])}>
          {t.common.cancel}
        </button>
        <button type="button" className="button button--primary" disabled={busy} aria-busy={sending === 'files' || undefined} onClick={() => picker.current?.click()}>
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
