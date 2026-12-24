import { useEffect, useId, useRef, type ReactNode } from 'react'
import { t } from '../i18n/index.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { CloseIcon } from '../ui/icons.js'
import { slideOut } from '../ui/sheetMotion.js'
import { windowOver } from '../ui/windowStack.js'
import './cardFieldsPanel.css'

/** The open panel as a step of the browser's history (`useCardAddress`). */
export interface FieldsStep {
  open: boolean
  show: () => void
  /** Takes the step back. */
  hide: () => void
  /** Puts back a step the browser took while something over the panel was to close first. */
  restore: () => void
}

/** Closes the window or the list open over the panel; `false` — the panel is on top. */
function closeOver(panel: HTMLDialogElement): boolean {
  const above = windowOver(panel)
  if (above !== null) {
    above.dispatchEvent(new Event('cancel', { cancelable: true }))
    return true
  }
  if (panel.querySelector('.select__list:popover-open') === null) return false
  // A list beside its field is no window: its Escape closes it alone.
  const field = panel.contains(document.activeElement) ? document.activeElement : null
  field?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  return field !== null
}

/**
 * The fields of a task's card in one column: a panel from the right edge over the card (BTN-2253). Nothing done in it
 * closes it, only ✕, Escape, a press left of it and "back". All of them take the panel's step of the history back, and
 * the step going slides the panel out, so an iPhone's gesture, which only moves the history, goes the same way. It stays
 * mounted while shut, so a launch picked and not saved is still there.
 */
export function CardFieldsPanel({ step, children }: { step: FieldsStep; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const heading = useId()
  const { open } = step
  // The step is on its way back: a second press would take the card's too.
  const hiding = useRef(false)
  // The browser has drawn the way back itself (Safari's swipe): the panel must not slide out once more.
  const drawn = useRef(false)

  const hide = () => {
    if (!open || hiding.current) return
    hiding.current = true
    step.hide()
  }

  useEffect(() => {
    const onPop = (event: PopStateEvent) => {
      drawn.current = 'hasUAVisualTransition' in event && event.hasUAVisualTransition === true
    }
    // Before the router's own listener.
    window.addEventListener('popstate', onPop, true)
    return () => window.removeEventListener('popstate', onPop, true)
  }, [])

  useEffect(() => {
    const panel = dialog.current
    if (panel === null) return
    const byHand = hiding.current
    hiding.current = false
    if (open) {
      if (panel.dataset.leaving !== undefined) {
        for (const animation of panel.getAnimations()) animation.cancel()
        delete panel.dataset.leaving
      }
      if (panel.open) return
      panel.showModal()
      frame.current?.focus({ preventScroll: true })
      return
    }
    if (!panel.open || panel.dataset.leaving !== undefined) return
    if (!byHand && closeOver(panel)) return step.restore()
    const gone = (run?: Animation) => {
      panel.close()
      run?.cancel()
      delete panel.dataset.leaving
    }
    if (drawn.current && !byHand) gone()
    else slideOut(panel, 'translateX(100%)', gone)
  }, [open])

  const backdrop = useBackdropClose(dialog, hide, { exit: false })
  return (
    <dialog
      ref={dialog}
      className="card-fields"
      aria-labelledby={heading}
      onCancel={(event) => {
        // React passes `cancel` up its own tree: from a list over the panel here, and from here to the card.
        event.stopPropagation()
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        if (!closeOver(event.currentTarget)) hide()
      }}
      onClose={(event) => {
        event.stopPropagation()
        // Chrome on Android closes a window by itself on a second "back" without a touch between.
        if (event.target === event.currentTarget) hide()
      }}
      {...backdrop}
    >
      <div ref={frame} className="card-fields__frame" tabIndex={-1}>
        <header className="card-fields__head">
          <h2 id={heading} className="card-fields__title">
            {t.card.fields.title}
          </h2>
          <button type="button" className="task-card__close" aria-label={t.card.fields.close} title={t.card.fields.close} onClick={hide}>
            <CloseIcon />
          </button>
        </header>
        <div className="task-card__side card-fields__body">{children}</div>
      </div>
    </dialog>
  )
}
