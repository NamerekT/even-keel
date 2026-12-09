import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { QuestionIcon } from './icons.js'
import { useTip } from './useTip.js'
import './tip.css'
import './buttonWithTip.css'

const BUSY_ACTION = ':scope > .button[aria-busy="true"]'

/**
 * An action and an attached help button; only a press opens or closes its tip.
 * While the action is busy (`aria-busy`, set by whoever renders it) the help is out of reach and its tip closed:
 * the pair reads as one button with the spinner in its middle (`buttonWithTip.css`).
 */
export function ButtonWithTip({ action, tip, label, className = '' }: { action: ReactNode; tip: ReactNode; label: string; className?: string }) {
  const { shown, anchor, tip: tipRef, toggle, close } = useTip<HTMLDivElement, HTMLDivElement>()
  const id = useId()
  const pair = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(false)

  // The action is any node and its busy mark may come from deep inside it, so the mark is watched on the element.
  useEffect(() => {
    const element = pair.current
    if (element === null) return
    const read = () => setBusy(element.querySelector(BUSY_ACTION) !== null)
    read()
    const watch = new MutationObserver(read)
    watch.observe(element, { attributes: true, attributeFilter: ['aria-busy'], childList: true, subtree: true })
    return () => watch.disconnect()
  }, [])

  // `close` touches only the tip's setter and timers, the same in every render.
  useEffect(() => {
    if (busy) close()
  }, [busy])

  return (
    <div ref={pair} className={`button-with-tip ${className}`}>
      {action}
      <div ref={anchor} className="button-with-tip__help">
        <button
          type="button"
          className="button button-with-tip__trigger"
          aria-label={label}
          aria-describedby={id}
          aria-expanded={shown}
          inert={busy}
          onClick={toggle}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || !shown) return
            event.preventDefault()
            event.stopPropagation()
            close()
          }}
        >
          <QuestionIcon />
        </button>
        <div id={id} hidden>{tip}</div>
        {shown && <div ref={tipRef} popover="manual" className="tip" role="tooltip">{tip}</div>}
      </div>
    </div>
  )
}
