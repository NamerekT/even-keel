import type { ReactNode } from 'react'
import { FoldPresence } from './Fold.js'
import '../tools/addPackage.css'

/** The refusal of a dialog's step, between its body and its foot: a later one grows in and folds away, the buttons under it glide (BTN-2236). */
export function DialogFailure({ children }: { children: ReactNode }) {
  const shown = children !== null && children !== undefined && children !== false
  return (
    <FoldPresence className="dialog-failure" appear={false}>
      {shown && (
        <div role="alert" className="notice notice--error add-package__failure">
          {children}
        </div>
      )}
    </FoldPresence>
  )
}
