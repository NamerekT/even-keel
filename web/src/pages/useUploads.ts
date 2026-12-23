import { useRef, useState } from 'react'
import { notice, noticeOf, type Notice } from '../../../src/notice/notice.js'
import { t } from '../i18n/index.js'
import type { AttachedFile } from '../live/connection.js'
import { distinctNames } from './chatFiles.js'
import type { VisualFiles } from './descriptionFiles.js'
import { fileMarkdown, inserted, linkedNames, settled, uploadMark } from './descriptionUpload.js'

interface Deps {
  text: string
  limit: number
  onText: (text: string) => void
  onUpload: (file: File) => Promise<AttachedFile>
  /** The Markdown field, null while the visual editor is open. */
  field: { current: HTMLTextAreaElement | null }
  /** The visual editor, null while the Markdown field is open. */
  visual: { current: VisualFiles | null }
}

/**
 * Files pasted or dropped into the description (BTN-773): each stands as a mark while it uploads, then becomes its
 * Markdown; a refusal takes the mark out and is shown under the editor. `write` is every change of the text, so a mark
 * settled after the user typed on lands in what they typed.
 */
export function useUploads({ text, limit, onText, onUpload, field, visual }: Deps) {
  const [pending, setPending] = useState(0)
  const [failure, setFailure] = useState<Notice | null>(null)
  const latest = useRef(text)
  latest.current = text
  const counter = useRef(0)
  const started = useRef(new Set<string>())

  const write = (next: string) => {
    latest.current = next
    onText(next)
  }

  // The view open when the upload answers, not the one it began in.
  const settle = (mark: string, final: string) => {
    if (visual.current !== null) visual.current.settle(mark, final)
    else write(settled(latest.current, mark, final))
  }

  /**
   * The marks go at the caret of the open view. A name the page gave after a moment is made distinct from the files of
   * the text and the uploads still under way (BTN-1909).
   */
  const start = (files: File[]) => {
    setFailure(null)
    const box = field.current
    let from = box?.selectionStart ?? latest.current.length
    let to = box?.selectionEnd ?? from
    const distinct = distinctNames(files, [...linkedNames(latest.current), ...started.current])
    for (const file of distinct) started.current.add(file.name)
    for (const file of distinct) {
      // A refusal at the service could come after the browser sent megabytes, or as a reset connection with no answer.
      if (file.size > limit) {
        setFailure(notice('builtin.fileTooLarge', { name: file.name, limit }))
        continue
      }
      const mark = uploadMark(t.card.edit.describe.uploading(file.name), ++counter.current)
      if (visual.current !== null) visual.current.place(mark)
      else {
        const placed = inserted(latest.current, from, to, `${mark} `)
        write(placed.text)
        from = to = placed.end
      }
      setPending((count) => count + 1)
      onUpload(file)
        .then(
          (done) => settle(mark, fileMarkdown(done.name, done.type, done.url)),
          (reason: unknown) => {
            settle(mark, '')
            setFailure(noticeOf(reason))
          },
        )
        .finally(() => setPending((count) => count - 1))
    }
    if (box !== null) requestAnimationFrame(() => field.current?.setSelectionRange(from, from))
  }

  return { pending, failure, write, start }
}
