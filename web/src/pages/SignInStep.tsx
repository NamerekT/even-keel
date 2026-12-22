import { Fragment, useRef, type ReactNode } from 'react'
import { Card } from '../ui/blocks.js'
import { useHeightGlide } from '../ui/useHeightGlide.js'

/**
 * The one card of the sign-in and invitation screens (BTN-2236): another `step` fades its words in while the card glides to
 * their height, so the logo over the centred card glides too. The screen renders it at one place for all its steps.
 */
export function SignInStep({ step, title, children }: { step: string; title: string; children: ReactNode }) {
  const card = useRef<HTMLElement>(null)
  useHeightGlide(card, step)
  return (
    <Card ref={card} className="sign-in__card" title={title}>
      <Fragment key={step}>{children}</Fragment>
    </Card>
  )
}
