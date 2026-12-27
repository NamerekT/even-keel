import type { AccountEntry } from '../../../src/account/model.js'
import { say, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { hubSessionsOnly, machineMarks } from '../machineSignIn.js'
import { useOpenSignIn } from '../signin/open.js'
import { fullSignInTarget } from '../signin/target.js'
import { MachineLabels } from '../ui/MachineLabel.js'
import { FoldPresence } from '../ui/Fold.js'
import { Tipped } from '../ui/Tipped.js'
import './machineAccounts.css'

/**
 * Under a hub long-token folder nobody polls for (BTN-1266), "limits from sessions only" with "Sign in fully". The
 * machines elsewhere the account is on are its row's "Machines" column (`AccountMachines`).
 */
export function MachineNotes({ entry, sending }: { entry: AccountEntry; sending: boolean }) {
  const { state } = useLive()
  return <FoldPresence appear={false}>{hubSessionsOnly(entry, state?.account?.accounts ?? [], state?.machineSignIns) && <div className="account-machines">
    <div className="account-machines__row"><SessionsOnly email={null} sending={sending} /></div>
  </div>}</FoldPresence>
}

/**
 * The accounts page's "Machines" column of a hub account (BTN-1309): a label for each machine elsewhere it is on —
 * signed in, on a long token only (a key, why in the tip), or its folder signed out there, whose press opens the sign-in
 * window on that folder. A machine it never signed in on is not named: "Add account" signs it in there.
 */
export function AccountMachines({ entry, sending }: { entry: AccountEntry; sending: boolean }) {
  const { state } = useLive()
  const open = useOpenSignIn()
  const machines = state?.machineSignIns
  const marks = machineMarks(entry, state?.account?.accounts ?? [], machines)
  return <MachineLabels items={marks.map((mark) => ({
    id: mark.machine,
    name: mark.name,
    ...(state?.machineColors?.[mark.machine] !== undefined && { color: state.machineColors[mark.machine] }),
    kind: mark.kind,
    ...(mark.kind === 'token' && {
      tip: mark.sessionsOnly ? <><span>{t.account.machineOnTokenTip(mark.name)}</span><span>{say(SESSIONS_ONLY)}</span></> : t.account.machineOnTokenTip(mark.name),
    }),
    ...(mark.kind === 'out' && {
      tip: mark.online ? t.account.machineSignedOut(mark.name) : t.account.machineOffline(mark.name),
      disabled: !mark.online || sending || machines?.find((each) => each.machine === mark.machine)?.login != null,
      onPress: () => open({ on: mark.machine, agent: entry.agent, ...(mark.account !== undefined && { folder: mark.account }), account: entry.status?.email ?? entry.lastEmail ?? entry.key }),
    }),
  }))} />
}

const SESSIONS_ONLY = { code: 'usage.sessionsOnly', params: {} } as const

/**
 * "Limits from sessions only" of an account no full sign-in polls (BTN-1266), why in its tip, and "Sign in fully" on
 * the hub: again in the hub's folder of `email`, else in a new one.
 */
export function SessionsOnly({ email, sending }: { email: string | null; sending: boolean }) {
  const { state } = useLive()
  const open = useOpenSignIn()
  return <>
    <Tipped className="account-machines__token" tip={say(SESSIONS_ONLY)} align="start" focusable>
      {t.account.sessionsOnly}
    </Tipped>
    <button type="button" className="button button--small" disabled={sending || state?.account?.login != null} onClick={() => open(fullSignInTarget(email, state?.account?.accounts ?? []))}>
      {t.account.signInFully}
    </button>
  </>
}
