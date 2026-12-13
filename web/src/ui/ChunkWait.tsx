import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n/index.js'
import { useBackdropClose } from './backdrop.js'
import { CloseIcon } from './icons.js'
import { useLastEscape } from './lastEscape.js'
import { Loader } from './Loader.js'
import './chunkWait.css'

/** The size of the window a placeholder stands for: the task card, the transcript or chat window, a wide or a narrow dialog. */
export type ChunkWaitSize = 'card' | 'window' | 'wide' | 'narrow'

/**
 * The `Suspense` fallback of a lazy window: a modal of the window's size with the loader, open at once while its
 * chunk is fetched. Escape, the cross and the backdrop close it as they would close the window; a phone's back gesture
 * goes to `onBack` where the window has one (BTN-2117).
 */
export function ChunkWait({ size, label, onClose, onBack = onClose }: { size: ChunkWaitSize; label: string; onClose: () => void; onBack?: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const backdrop = useBackdropClose(dialog, onClose)
  const escaped = useLastEscape()

  useEffect(() => {
    const shown = dialog.current
    if (shown?.open === false) shown.showModal()
    return () => shown?.close()
  }, [])

  return createPortal(
    <dialog
      ref={dialog}
      className={`chunk-wait chunk-wait--${size}`}
      aria-label={label}
      aria-busy="true"
      onCancel={(event) => {
        event.preventDefault()
        if (escaped()) onClose()
        else onBack()
      }}
      {...backdrop}
    >
      <div className="chunk-wait__frame">
        <header className="chunk-wait__head">
          <button type="button" className="panel__close" aria-label={t.common.close} title={t.common.close} onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        <Loader phase="in" label={label} fit="fill" />
      </div>
    </dialog>,
    document.body,
  )
}
