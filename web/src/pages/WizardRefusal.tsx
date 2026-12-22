import { useEffect, useState } from 'react'
import type { Notice } from '../../../src/notice/notice.js'
import { say } from '../i18n/index.js'
import { Glide } from '../ui/Glide.js'
import { NoticeFixButton } from './FixButtons.js'
import { AddFolderHelp } from './RootSelect.js'

/** A refusal under the wizard's summary with the button to its fix where the page has one; `onFixed` checks the fields again. */
export function WizardRefusal({ notice, onFixed }: { notice: Notice | null; onFixed: () => void }) {
  return (
    <Glide className="glide--wide">
      {notice !== null && (
        <>
          <p className="notice notice--error">
            {say(notice)} <NoticeFixButton project={null} notice={notice} onFixed={onFixed} />
          </p>
          <AddFolderHelp notice={notice} onRecheck={onFixed} />
        </>
      )}
    </Glide>
  )
}

/**
 * The service's refusal of Add (BTN-1861). It reads the fields again and may refuse one the last check passed — git lost
 * its name and e-mail since — so each refusal checks the fields again, and their lines stop saying the old answer. A
 * refusal fixed from its own button goes: the next Add asks the service anew.
 */
export function AddRefusal({ notice, onRecheck }: { notice: Notice | null; onRecheck: () => void }) {
  const [fixed, setFixed] = useState<Notice | null>(null)
  useEffect(() => {
    if (notice !== null) onRecheck()
    // A new refusal is a new object (`useCommand`): once per refusal, not per render.
  }, [notice])
  const fix = () => {
    setFixed(notice)
    onRecheck()
  }
  return <WizardRefusal notice={notice === fixed ? null : notice} onFixed={fix} />
}
