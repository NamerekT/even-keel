import type { MachineSignIn } from '../../../src/state.js'
import { say, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { CommandBlock } from '../ui/blocks.js'
import { CliProgress, mb } from './CliCopies.js'
import { InstallButton, InstallOutput, installOf } from './CliInstall.js'
import { useCheckedSwitch } from './CliSource.js'
import { cliText } from './cliText.js'
import './cliCopies.css'

/**
 * The CLI of an agent a machine elsewhere lacks (BTN-1502), opened from its tile in "A new account on …": the command its
 * service would run, "Install" running it there and its output, "Check again" after an install by hand. Where nobody
 * can install it (a container) the machine runs the checked copy: the hub's own move to it is what the machine follows
 * (BTN-1516), so the button says the hub's sessions move too. The move asks the download first like any other
 * (`useCheckedSwitch`, BTN-1827), and a hub left on a copy nobody downloaded offers the download here.
 */
export function MachineCliInstall({ machine, agent, back }: { machine: MachineSignIn; agent: string; back: () => void }) {
  const view = t.machinePanel.view
  const text = cliText()
  const { state } = useLive()
  const { send, sending, failure } = useCommand()
  const checked = useCheckedSwitch(agent)
  const busy = sending || checked.sending
  const title = (t.account.agents as Record<string, string>)[agent] ?? agent
  const command = machine.installs?.[agent]
  const install = installOf(machine.install, agent)
  const hubCopy = state?.cliCopies?.[agent]
  const hubChecked = hubCopy !== undefined && hubCopy.source !== 'system'
  // The hub's consent is the machine's (BTN-1516): without a copy on the hub neither of them fetches one.
  const waiting = hubChecked && (hubCopy.status === 'missing' || hubCopy.status === 'failed')
  const aside = hubCopy === undefined ? null : !hubChecked ? view.checkedNote : waiting ? view.checkedWaiting(machine.name) : hubCopy.status === 'ready' ? view.checkedComing(machine.name) : null
  return (
    <>
      <div className="add-package__body">
        <div className="cli-copy">
          <p>{command === undefined ? view.installNone(title, machine.name) : view.installLead(title, machine.name)}</p>
          {command !== undefined && <CommandBlock command={command} />}
          {install !== null && <InstallOutput install={install} title={title} />}
          {aside !== null && <p className="cli-copy__aside">{aside}</p>}
          {hubChecked && hubCopy.status === 'downloading' && <CliProgress provider={agent} copy={hubCopy} />}
        </div>
      </div>
      {[failure, checked.failure].map((each, index) => each && <p key={index} role="alert" className="notice notice--error add-package__failure">{say(each)}</p>)}
      <footer className="add-package__foot cli-install__foot">
        <button type="button" className="button" disabled={busy} onClick={back}>
          ← {t.account.back}
        </button>
        <span className="add-package__spacer" />
        <button type="button" className="button" disabled={busy} onClick={() => void send('machines/checkClis', { machine: machine.machine })}>
          {text.again}
        </button>
        {hubCopy !== undefined && !hubChecked && (
          <button type="button" className={`button${command === undefined ? ' button--primary' : ''}`} disabled={busy} onClick={() => checked.pick()}>
            {view.useChecked}
          </button>
        )}
        {waiting && (
          <button type="button" className={`button${command === undefined ? ' button--primary' : ''}`} disabled={busy} onClick={() => void send('cli/download', { agent, ...(hubCopy.source === 'latest' ? { source: 'latest' } : {}) })}>
            {hubCopy.status === 'failed' ? text.retry : text.download(mb(hubCopy.approximate))}
          </button>
        )}
        {command !== undefined && <InstallButton primary small={false} install={install} busy={busy} onInstall={() => void send('machines/installCli', { machine: machine.machine, agent })} />}
      </footer>
      {checked.dialog}
    </>
  )
}
