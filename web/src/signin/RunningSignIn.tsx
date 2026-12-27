import { useEffect, useId, useRef } from 'react'
import type { AccountLogin } from '../../../src/account/model.js'
import type { EvenKeelState, MachineSignIn } from '../../../src/state.js'
import { agentLabel } from '../accountName.js'
import { loginStage } from '../accounts.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { machineLogin } from '../machineSignIn.js'
import { LOGIN_FOCUS, loginHeading } from '../layout/accountParts.js'
import { DialogFailure } from '../ui/DialogFailure.js'
import { CloseIcon } from '../ui/icons.js'
import { useHeightGlide } from '../ui/useHeightGlide.js'
import { useWindowExit } from '../ui/windowExit.js'
import { machineSend } from './commands.js'
import { LoginBody } from './LoginBody.js'
import '../tools/addPackage.css'

/**
 * The sign-in window with no address (BTN-2599): a sign-in under way, the hub's first, over whatever page is open. The
 * server holds it, so it shows in every tab and after a reload, and goes once the sign-in ends. Closing cancels it:
 * one left running would keep its place's sign-in buttons greyed with nothing on screen.
 */
export function RunningSignIn({ state }: { state: EvenKeelState }) {
  const hub = state.account.login
  if (hub !== null) return <Running state={state} login={hub} />
  const machine = machineLogin(state.machineSignIns)
  return machine?.login == null ? null : <Running state={state} machine={machine} login={machine.login} />
}

function Running({ state, machine, login }: { state: EvenKeelState; machine?: MachineSignIn; login: AccountLogin }) {
  const { send, sending, failure } = useCommand()
  const dialog = useRef<HTMLDialogElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const title = useId()

  useWindowExit(dialog)
  useHeightGlide(frame, loginStage(login))
  useEffect(() => {
    if (dialog.current?.open !== false) return
    dialog.current.showModal()
    // showModal focuses the first control, the ×: an Enter there would cancel the sign-in.
    dialog.current.querySelector<HTMLElement>(LOGIN_FOCUS)?.focus()
  })

  const steps = machine === undefined ? send : machineSend(machine.machine, send)
  const cancel = () => void steps('account/cancel')

  // No close on a backdrop click: the user goes to another tab for the link and a stray click on return would end the sign-in.
  return (
    <dialog
      ref={dialog}
      className="add-package"
      aria-labelledby={title}
      onCancel={(event) => {
        event.preventDefault()
        cancel()
      }}
    >
      <div ref={frame} className="add-package__frame add-package__frame--steps">
        <header className="add-package__head">
          <h2 id={title} className="add-package__title">
            {machine === undefined ? loginHeading(state.account) : t.account.machineLogin(agentLabel(login.agent), machine.name)}
          </h2>
          <button type="button" className="panel__close" aria-label={t.account.cancelLogin} disabled={sending} onClick={cancel}>
            <CloseIcon />
          </button>
        </header>
        <LoginBody state={state} machine={machine} login={login} sending={sending} send={steps} />
        <DialogFailure>{failure !== null && say(failure)}</DialogFailure>
        {login.error === null && (
          <footer className="add-package__foot">
            <span className="add-package__spacer" />
            <button type="button" className="button" disabled={sending} onClick={cancel}>
              {t.account.cancelLogin}
            </button>
          </footer>
        )}
      </div>
    </dialog>
  )
}
