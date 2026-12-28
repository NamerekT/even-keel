import type { AccountLogin } from '../../../src/account/model.js'
import { CODEX } from '../../../src/codex/name.js'
import { OPENCODE } from '../../../src/opencode/name.js'
import type { EvenKeelState, MachineSignIn } from '../../../src/state.js'
import { agentLabel } from '../accountName.js'
import { t } from '../i18n/index.js'
import { machineLoginFacts } from '../machineSignIn.js'
import { Fact, FactList } from '../ui/blocks.js'
import { LoginSteps, type Send } from '../layout/accountParts.js'
import '../layout/machineAccounts.css'

/**
 * A sign-in under way, on the hub or a machine elsewhere alike: its steps, and for a machine's whose sign-in it is —
 * the link opens in the person's browser, the code goes back through the hub to the machine's CLI.
 */
export function LoginBody({ state, machine, login, sending, send }: { state: EvenKeelState; machine?: MachineSignIn; login: AccountLogin; sending: boolean; send: Send }) {
  const facts = machine === undefined ? null : machineLoginFacts(machine, state)
  return (
    <div className="add-package__body">
      {machine !== undefined && facts !== null && (
        <>
          <FactList className="machine-login__facts">
            <Fact label={t.account.machineLoginAgent}><dd>{agentLabel(login.agent)}</dd></Fact>
            <Fact label={t.account.machineLoginProvider}><dd>{t.account.access[facts.access]}</dd></Fact>
            <Fact label={t.account.machineLoginFolder}><dd>{facts.folder ?? t.account.machineLoginNewFolder}</dd></Fact>
            {facts.email !== null && facts.email !== facts.folder && <Fact label={t.account.machineLoginEmail}><dd>{facts.email}</dd></Fact>}
          </FactList>
          {facts.used !== null && <p className="add-package__lead">{facts.used ? t.account.machineLoginUsed(machine.name) : t.account.machineLoginUnused(machine.name)}</p>}
        </>
      )}
      {machine !== undefined && <p className="login-rows__aside">{login.token === undefined ? t.account.machineLoginNote : t.account.machineIssueNote}</p>}
      <LoginSteps login={login} device={login.agent === CODEX || login.agent === OPENCODE} sending={sending} send={send} />
    </div>
  )
}
