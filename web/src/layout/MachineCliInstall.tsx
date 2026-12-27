import type { MachineSignIn } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { CliOffer } from './CliOffer.js'
import './cliCopies.css'

/**
 * The CLI of an agent a machine elsewhere lacks (BTN-1502): the offer every place shows (`CliOffer`, BTN-1830) for this
 * machine — the command its service would run with "Install" and "Check again", or where nobody can install it (a
 * container) the checked copy and the latest, which move the hub's own sessions too: the machine follows the hub's
 * choice and consent (BTN-1516). `back` is absent where this is the first step of its window.
 */
export function MachineCliInstall({ machine, agent, back }: { machine: MachineSignIn; agent: string; back?: () => void }) {
  return (
    <>
      <div className="add-package__body">
        <CliOffer provider={agent} machine={machine} />
      </div>
      {back !== undefined && (
        <footer className="add-package__foot cli-install__foot">
          <button type="button" className="button" onClick={back}>
            ← {t.account.back}
          </button>
        </footer>
      )}
    </>
  )
}
