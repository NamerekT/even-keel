import { useEffect, useId, useRef, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { reportTexts } from '../i18n/report-texts.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { CloseIcon } from '../ui/icons.js'
import '../tools/addPackage.css'
import './reports.css'

interface Props {
  title: string
  /** `settings` — a smaller window as high as its content; else one height for every report. */
  look?: 'report' | 'settings'
  /** Between the head and the body: the projects' tabs. */
  strip?: ReactNode
  /** Over the foot: why the last press was refused. */
  failure?: ReactNode
  foot: ReactNode
  body?: Ref<HTMLDivElement>
  onScroll?: () => void
  onClose: () => void
  children: ReactNode
}

/** A window of the reports. Each closes alone: a `cancel` that bubbled up from another window is not its own. */
export function ReportDialog({ title, look = 'report', strip, failure, foot, body, onScroll, onClose, children }: Props) {
  const text = reportTexts()
  const dialog = useRef<HTMLDialogElement>(null)
  const backdrop = useBackdropClose(dialog, onClose)
  const titleId = useId()
  useEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal()
  }, [])

  return createPortal(
    <dialog
      ref={dialog}
      className={`add-package report-dialog report-dialog--${look}`}
      aria-labelledby={titleId}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        onClose()
      }}
      {...backdrop}
    >
      <div className="add-package__frame report-dialog__frame">
        <header className="add-package__head report-dialog__head">
          <h2 id={titleId} className="add-package__title report-dialog__title">
            {title}
            <span className="tag">{text.preview}</span>
          </h2>
          <button type="button" className="panel__close" aria-label={text.close} onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        {strip}
        <div ref={body} className="add-package__body report-dialog__body" onScroll={onScroll}>
          {children}
        </div>
        {failure}
        <footer className="add-package__foot">{foot}</footer>
      </div>
    </dialog>,
    document.body,
  )
}
