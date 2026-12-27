import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { t } from '../i18n/index.js'
import { askedWays } from '../machineSignIn.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { CloseIcon } from '../ui/icons.js'
import { AgentIcon } from './accountParts.js'
import '../tools/addPackage.css'
import './accountAdd.css'

interface Asking {
  agent: string
  ways: readonly string[]
  run: (way: string) => void
}

/**
 * A sign-in again of a folder (BTN-2601): `signIn` runs it at once with the way told, and asks the person first when
 * the agent has several and nothing tells which. `asking` is the window of the question, to render beside the button.
 */
export function useSignInWay(): { signIn: (agent: string, told: string | undefined, run: (way?: string) => void) => void; asking: ReactNode } {
  const [question, setQuestion] = useState<Asking | null>(null)
  const signIn = (agent: string, told: string | undefined, run: (way?: string) => void) => {
    const ways = askedWays(agent, told)
    if (ways === null) run(told)
    else setQuestion({ agent, ways, run })
  }
  const asking = question !== null && <WayDialog {...question} onClose={() => setQuestion(null)} />
  return { signIn, asking }
}

function WayDialog({ agent, ways, run, onClose }: Asking & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const backdrop = useBackdropClose(dialog, onClose)
  const heading = useId()
  useEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal()
    dialog.current?.querySelector<HTMLElement>('.add-package__kind')?.focus()
  }, [])
  return (
    <dialog ref={dialog} className="add-package" aria-labelledby={heading} {...backdrop}
      onCancel={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}>
      <div className="add-package__frame">
        <header className="add-package__head">
          <h2 id={heading} className="add-package__title">{t.account.wayAsk}</h2>
          <button type="button" className="panel__close" aria-label={t.common.close} onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        <div className="add-package__body">
          <p className="add-package__lead">{t.account.wayAskLead}</p>
          <div className="add-package__kinds account-add__providers">
            {ways.map((way) => {
              const words = t.addAccount.way.opencode[way as 'chatgpt' | 'copilot']
              return (
                <button key={way} type="button" className="add-package__kind" onClick={() => { onClose(); run(way) }}>
                  <span className="add-package__kind-icon"><AgentIcon agent={agent} /></span>
                  <span className="add-package__kind-title">{words.title}</span>
                  <span className="add-package__kind-desc">{words.gets}</span>
                </button>
              )
            })}
          </div>
        </div>
      </div>
    </dialog>
  )
}
