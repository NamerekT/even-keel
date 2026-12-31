import { Fragment } from 'react'
import { Link, useLocation } from 'react-router'
import { launchBlock, type AccountEntry, type AccountView } from '../../../src/account/model.js'
import { loginEndsFrom, loginLeft } from '../account-state.js'
import { accountName, agentLabel, folderName } from '../accountName.js'
import { paysPerToken } from '../accounts.js'
import { t } from '../i18n/index.js'
import { tokenState } from '../longToken.js'
import { goKeyExpired } from '../../../src/limits/usage.js'
import { chatGptRevoked } from '../machineSignIn.js'
import { openTab, SHARED_SCOPE } from '../pages/settingsStore.js'
import { COPILOT_SETTINGS } from '../pages/noticeFix.js'
import { copilotOff } from '../../../src/opencode/support.js'
import { Band } from '../ui/blocks.js'
import { FoldPresence, FoldSlot } from '../ui/Fold.js'
import { stillMotion } from '../ui/landing.js'
import { AccountNotes, NoteActions, runOutShown, SignInLeft, signInMixup, type Send } from './accountParts.js'

export type ProblemTone = 'error' | 'warn'

const DAY_MS = 86_400_000
const ANCHOR = 'account-'
/** Where the CLI's refusal of a lapsed plan sends the user to pay or renew (BTN-2013). */
const CLAUDE_BILLING = 'https://claude.ai/settings/billing'

/**
 * How bad the account's exceptions are (BTN-1420): an error where its sessions cannot run or run on the wrong account,
 * a warning where they still run but something waits for the user. Null — nothing to show.
 */
export function problemTone(entry: AccountEntry, view: AccountView, now: Date): ProblemTone | null {
  const end = endTone(entry, now)
  const runOut = runOutShown(entry, view.accounts, now) ? signInTone(entry) : null
  if (entry.needsLogin || entry.planLapsed !== undefined || copilotOff(entry) || entry.error !== null ||goKeyExpired(entry.usage) || chatGptRevoked(entry) || signInMixup(entry, view.accounts) !== null ||
    end === 'error' || runOut === 'error') return 'error'
  if (entry.removing || entry.spendingLimit != null || launchBlock(view, entry.key)?.code === 'account.extraFree' || end === 'warn' || runOut === 'warn') return 'warn'
  return null
}

/** How bad a sign-in that reads signed in but does not work is: an expired access token a session may still renew. */
export function signInTone(entry: AccountEntry): ProblemTone {
  return entry.usage.reason?.code === 'usage.chatGptExpired' ? 'warn' : 'error'
}

/** What the end of a sign-in or of a long token alone says of a row, the hub's or a machine's (BTN-2602). */
export function endTone(entry: AccountEntry, now: Date): ProblemTone | null {
  const token = entry.longToken === undefined ? 'fine' : tokenState(entry.longToken, now)
  if (token === 'refused' || token === 'over') return 'error'
  // A day before the early end of the sign-in's window: it may end any moment of the window (BTN-1443).
  const ending = entry.loginExpiresAt !== null && Date.parse(loginEndsFrom(entry.loginExpiresAt)) - now.getTime() < DAY_MS
  return ending || token === 'ending' ? 'warn' : null
}

/**
 * A claude.ai sign-in in its last week: its row shows the time left with "Renew" (BTN-2622), while the account's
 * problem waits for `endTone`.
 */
export function renewDue(entry: AccountEntry, now: Date): boolean {
  return !paysPerToken(entry) && entry.longToken === undefined && loginLeft(entry.loginExpiresAt, now).renew
}

/** The row's `id`,the same in the drawer and on `/accounts`, whose address carries it as `#account-<key>`. */
export function accountAnchor(key: string): string {
  return `${ANCHOR}${key}`
}

/** The account key an address's `#account-<key>` names; null for any other hash. */
export function accountOfAnchor(hash: string): string | null {
  let id: string
  try {
    id = decodeURIComponent(hash.replace(/^#/, ''))
  } catch {
    return null
  }
  return id.startsWith(ANCHOR) && id.length > ANCHOR.length ? id.slice(ANCHOR.length) : null
}

/** Scrolls to the account's row, lights it in the colour of its problem and puts the focus on the fix. */
export function goToAccount(key: string): void {
  const row = document.getElementById(accountAnchor(key))
  if (row === null) return
  row.scrollIntoView({ block: 'center', behavior: stillMotion() ? 'auto' : 'smooth' })
  row.classList.remove('account-flash')
  void row.offsetWidth
  row.classList.add('account-flash')
  row.addEventListener('animationend', () => row.classList.remove('account-flash'), { once: true })
  // A fix held by a chain keeps the focus too: its tip says why.
  row.querySelector<HTMLElement>('.account-problem .ui-band__action :is(button, a):not(:disabled)')?.focus({ preventScroll: true })
}

/** The account in the summary: its folder, and its agent where an account of another agent bears the same name. */
function summaryName(entry: AccountEntry, accounts: AccountEntry[]): string {
  const name = accountName(entry, accounts)
  const twin = accounts.some((each) => each.agent !== entry.agent && accountName(each, accounts) === name)
  return `${twin ? `${agentLabel(entry.agent)} › ${name}` : name} (${folderName(entry.agent, entry.key)})`
}

/**
 * Which accounts have problems, above the agents' cards: one band, red if any of them is an error. It does not say what
 * is wrong — the band under each row does; each name leads there, by the address's anchor on the page (`page`).
 */
export function AccountProblems({ view, now, page = false }: { view: AccountView; now: Date; page?: boolean }) {
  const found = view.accounts.map((entry) => ({ entry, tone: problemTone(entry, view, now) })).filter((each) => each.tone !== null)
  const words = t.account.problems(found.length)
  const link = (entry: AccountEntry) => {
    const name = summaryName(entry, view.accounts)
    return page ? <AnchorLink anchor={accountAnchor(entry.key)} onClick={() => goToAccount(entry.key)}>{name}</AnchorLink>
      : <button type="button" className="account-problems__name" onClick={() => goToAccount(entry.key)}>{name}</button>
  }
  return <FoldSlot>{found.length > 0 && <Band tone={found.some((each) => each.tone === 'error') ? 'error' : 'warn'} className="account-problems">
    <span>{words.before}{found.map(({ entry }, index) => <Fragment key={entry.key}>{index > 0 && ', '}{link(entry)}</Fragment>)}{words.after}</span>
  </Band>}</FoldSlot>
}

/** A name leading to its account's row; the page's query, the machine of the view with it, stays (BTN-1575). */
function AnchorLink({ anchor, onClick, children }: { anchor: string; onClick: () => void; children: string }) {
  const { search } = useLocation()
  return <Link className="account-problems__name" to={{ search, hash: anchor }} onClick={onClick}>{children}</Link>
}

interface ProblemProps {
  entry: AccountEntry
  view: AccountView
  now: Date
  send: Send
  sending: boolean
}

/**
 * The account's problems under its row, each with its fix: red for an error, yellow for a warning; a plain band with
 * the sign-in's time left and "Renew" while that is no problem yet (`renewDue`).
 */
export function AccountProblem({ entry, view, now, send, sending }: ProblemProps) {
  const tone = problemTone(entry, view, now) ?? (renewDue(entry, now) ? 'note' : null)
  return <FoldPresence appear={false}>{tone !== null && <Band tone={tone} className="account-problem" action={<>
    <NoteActions entry={entry} view={view} now={now} send={send} sending={sending} />
    {entry.error !== null && !entry.needsLogin && <a className="button button--small" href="/status">{t.account.checkConnection}</a>}
    {launchBlock(view, entry.key)?.code === 'account.planLapsed' &&
      <a className="button button--small" href={CLAUDE_BILLING} target="_blank" rel="noreferrer">{t.account.renewPlan}</a>}
    {launchBlock(view, entry.key)?.code === 'account.copilotOff' &&
      <a className="button button--small" href={COPILOT_SETTINGS} target="_blank" rel="noreferrer">{t.account.copilotSettings}</a>}
    {launchBlock(view, entry.key)?.code === 'account.extraFree' && <Link className="button button--small" to="/settings" onClick={() => openTab(SHARED_SCOPE, 'launch')}>{t.shared.launch}</Link>}
  </>}>
    {tone === 'note' ? <SignInLeft expiresAt={entry.loginExpiresAt!} now={now} />
      : <AccountNotes entry={entry} view={view} now={now} send={send} sending={sending} bare />}
  </Band>}</FoldPresence>
}
