import type { AccountLogin } from '../../../src/account/model.js'
import { CLAUDE } from '../../../src/claude/name.js'
import { CODEX } from '../../../src/codex/name.js'
import { OPENCODE } from '../../../src/opencode/name.js'
import type { EvenKeelState, MachineSignIn } from '../../../src/state.js'
import { agentLabel, folderName } from '../accountName.js'
import { t } from '../i18n/index.js'
import { hubLoginFacts, machineLoginFacts } from '../machineSignIn.js'
import { Fact, FactList } from '../ui/blocks.js'
import { LoginSteps, type Send } from '../layout/accountParts.js'
import '../layout/machineAccounts.css'

interface Props {
  state: EvenKeelState
  machine?: MachineSignIn
  login: AccountLogin
  sending: boolean
  send: Send
  /** The hub's account the window was opened for (BTN-2678). */
  chosen?: string
}

/**
 * A sign-in under way, on the hub or a machine elsewhere alike: whose account to sign in with and the folder it goes to,
 * then its steps. A machine's link opens in the person's browser, the code goes back through the hub to its CLI.
 */
export function LoginBody({ state, machine, login, sending, send, chosen }: Props) {
  const there = machine === undefined ? null : machineLoginFacts(machine, state, chosen)
  const facts = there ?? hubLoginFacts(login, state.account.accounts, chosen)
  const { account, folder } = facts
  // A new account's full sign-in on the hub has nothing to tell yet.
  const told = machine !== undefined || login.token !== undefined || account !== null || typeof folder === 'string'
  // Claude signs in two ways, named as the cards that picked one; the other agents by whose sign-in it is.
  const by = login.agent !== CLAUDE ? t.account.access[facts.access] : t.addAccount.sign[login.token === undefined ? 'full' : 'token'].title
  return (
    <div className="add-package__body">
      {told && (
        <FactList className="machine-login__facts">
          <Fact label={t.account.machineLoginAgent}><dd>{agentLabel(login.agent)}</dd></Fact>
          <Fact label={t.account.machineLoginProvider}><dd>{by}</dd></Fact>
          {account !== null && <Fact label={t.account.machineLoginAccount}><dd>{account.name}</dd></Fact>}
          {account !== null && account.email !== null && account.email !== account.name && <Fact label={t.account.machineLoginEmail}><dd>{account.email}</dd></Fact>}
          {folder !== undefined && <Fact label={t.account.machineLoginFolder}><dd>{folder === null ? facts.intoShared === true ? t.account.machineLoginNewShared : t.account.machineLoginNewFolder : folderName(login.agent, folder)}</dd></Fact>}
        </FactList>
      )}
      {facts.toToken && <p className="notice notice--warn">{t.account.tokenTakesOver}</p>}
      {there !== null && there.used !== null && <p className="add-package__lead">{there.used ? t.account.machineLoginUsed(machine!.name) : t.account.machineLoginUnused(machine!.name)}</p>}
      {machine !== undefined && <p className="login-rows__aside">{login.token === undefined ? t.account.machineLoginNote : t.account.machineIssueNote}</p>}
      <LoginSteps login={login} who={account} device={login.agent === CODEX || login.agent === OPENCODE} sending={sending} send={send} />
    </div>
  )
}
