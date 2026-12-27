import { say, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import type { MachineToken } from '../machineAccountView.js'
import { useOpenSignIn } from '../signin/open.js'
import { Tipped } from '../ui/Tipped.js'
import { SessionsOnly } from './MachineSignIns.js'
import type { MachineRows } from './machineRows.js'

const WINDOWS_DIFFER = { code: 'usage.tokenWindowsDiffer', params: {} } as const

/**
 * Under a machine elsewhere's folder on a long token: "limits from sessions only" with "Sign in fully" on the hub
 * (BTN-1266), or "limits differ from the hub's" with "New token" for the hub's full sign-in of its e-mail (BTN-1267).
 * With neither its row draws none, so that it folds away.
 */
export function MachineTokenNote({ token, machine }: { token: MachineToken; machine: MachineRows }) {
  const { state } = useLive()
  const open = useOpenSignIn()
  const busy = machine.busy
  const email = token.email
  const hub = email === null ? undefined : state?.account.accounts.find((entry) => entry.agent === 'claude' && entry.longToken === undefined && entry.status?.email === email)
  return <div className="account-machines">
    {token.sessionsOnly && <div className="account-machines__row"><SessionsOnly email={email} sending={false} /></div>}
    {token.limitsDiffer && <div className="account-machines__row">
      <Tipped className="account-machines__token" tip={say(WINDOWS_DIFFER)} align="start" focusable>{t.machinePage.limitsDiffer}</Tipped>
      {hub !== undefined && machine.online && (
        <button type="button" className="button button--small" disabled={busy}
          onClick={() => open({ on: machine.card.id, agent: 'claude', account: email!, sign: 'token' })}>
          {t.account.newKey.longToken}
        </button>
      )}
    </div>}
  </div>
}
