import { Fold } from '../ui/Fold.js'
import { useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react'
import { launchBlock, loginBlockNotice, renewBlock, type AccountEntry, type AccountLogin, type AccountView } from '../../../src/account/model.js'
import { CLAUDE } from '../../../src/claude/name.js'
import { CODEX } from '../../../src/codex/name.js'
import { COPILOT } from '../../../src/copilot/name.js'
import { limitSpans } from '../../../src/limits/model.js'
import type { Notice } from '../../../src/notice/notice.js'
import { OPENCODE } from '../../../src/opencode/name.js'
import { copilotOff } from '../../../src/opencode/support.js'
import type { AccountSpend, AccountTokens } from '../../../src/stats/model.js'
import { accountRefused, loginRow, pastedCodeProblem, providerHint, tokenHere, type LoginRow, type PastedCodeProblem } from '../accountAdd.js'
import { FieldStrip } from '../ui/FieldStrip.js'
import { goKeyExpired } from '../../../src/limits/usage.js'
import { chatGptRevoked, type SignInAccount } from '../machineSignIn.js'
import { retryBody } from '../signin/commands.js'
import { useOpenSignIn } from '../signin/open.js'
import { HUB_PLACE } from '../signin/target.js'
import { accountName, agentLabel, globalFolder, sameAccountAs } from '../accountName.js'
import { CLI_MISSING, connectionOf, paysPerToken, type Provider } from '../accounts.js'
import { formatMoment } from '../format.js'
import { say, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { tokenProblem, tokenTip } from '../longToken.js'
import { machineSums } from '../machineAccountView.js'
import { loginLeft, loginWindowTip } from '../state.js'
import { loadedData, useStatsAnswer, type Loaded } from '../stats/common.js'
import { formatUsd } from '../stats/format.js'
import { FolderIcon } from '../ui/fileIcons.js'
import { ClaudeIcon, CodexIcon, CopilotIcon, OpenCodeIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'
import { CommandBlock } from '../ui/blocks.js'
import { installCommand } from './cliText.js'
import { keyWord } from './keyWord.js'
import type { MachineRows } from './machineRows.js'
import './accountAdd.css'

export type Send = (name: string, body?: Record<string, unknown>) => Promise<boolean>

/**
 * The spend in dollars of today and of 30 days by account folder key; `undefined` while Tally is still reading — the
 * numbers say so in place, the top bar does not (BTN-1257); null — it answered with no data.
 */
export type Spend = Record<string, AccountSpend> | null | undefined

/**
 * The spend by account folder from Tally, read only while there is an API account to show it for. `machine` — `account`
 * is a machine elsewhere's view: its own folders' sums by the view's keys (`machineSums`).
 */
export function useSpend(account: AccountView | undefined, machine?: MachineRows | null): Spend {
  const { statsSpend } = useLive()
  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, [])
  const wanted = account?.accounts.some(spendsByKey) === true
  const spend = readingOr(wanted, useStatsAnswer(wanted ? `spend|${tz}` : null, () => statsSpend(tz)))
  return machine == null ? spend : machineSums(spend, machine)
}

/** The tokens of today and of 30 days by account folder key; `undefined` while Tally is still reading, null — no data. */
export type Tokens = Record<string, AccountTokens> | null | undefined

/**
 * The tokens from Tally, read only while there is an account whose limit nothing tells to show them for (BTN-342);
 * `machine` as in `useSpend`.
 */
export function useTokens(account: AccountView | undefined, machine?: MachineRows | null): Tokens {
  const { statsTokens } = useLive()
  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, [])
  const wanted = account?.accounts.some((entry) => !spendsByKey(entry) && !limitSpans(entry.limits).some((span) => entry.limits?.[span] != null)) === true
  const tokens = readingOr(wanted, useStatsAnswer(wanted ? `tokens|${tz}` : null, () => statsTokens(tz)))
  return machine == null ? tokens : machineSums(tokens, machine)
}

function readingOr<T>(wanted: boolean, loaded: Loaded<T> | null): T | null | undefined {
  return wanted && loaded === null ? undefined : loadedData(loaded)
}

/**
 * A key account that shows today's spend for its limits. Copilot's token reads its monthly allowance instead and pays in
 * AI credits Tally does not price.
 */
export function spendsByKey(entry: AccountEntry): boolean {
  return paysPerToken(entry) && entry.agent !== COPILOT
}

/**
 * The line an OpenCode or Copilot account shows instead of empty limit rows while its provider gave it no window — a
 * sign-in with none (OpenCode Zen, the machine's Copilot) or no answer yet — with why; `null` — it shows its windows
 * or spend (BTN-341).
 */
export function limitsNote(entry: AccountEntry): string | null {
  if ((entry.agent !== OPENCODE && entry.agent !== COPILOT) || spendsByKey(entry)) return null
  const limits = entry.limits
  if (limitSpans(limits).some((span) => (limits?.[span] ?? null) !== null)) return null
  return entry.usage.reason === null ? t.account.noLimits : `${t.account.noLimits} — ${say(entry.usage.reason)}`
}

/** The other accounts on the same subscription, whose limits are this one's too (`RateLimits.pool`); null — none. */
export function sharedLimitText(entry: AccountEntry, accounts: AccountEntry[]): string | null {
  const pool = entry.limits?.pool
  if (pool === undefined) return null
  const others = accounts.filter((each) => each.key !== entry.key && each.limits?.pool === pool)
  return others.length === 0 ? null : t.account.sharedLimit(others.map((each) => accountName(each, accounts)))
}

export function spendText(spend: Spend, key: string): string {
  if (spend === undefined) return t.account.todayReading
  if (spend === null) return t.account.todayNone
  return t.account.today(formatUsd(spend[key]?.day ?? 0))
}

const COPIED_MS = 2000
/** How long the other sign-in link's place is held; `claude setup-token` prints it about 3 s after its own (BTN-2708). */
const OTHER_LINK_WAIT_MS = 15_000

/**
 * Whose account it is, as the agent's icon before the name in the account's colour, so two folders of one e-mail
 * (Claude and Codex) or of look-alike names still read apart. Pointed at, it names the agent and how the account signs
 * in, and gives its quiet details: the sign-in left, a configuration still on its way. `dot` — the drawer's
 * way: the colour as a dot before a plain agent icon.
 */
export function AccountMark({ entry, now, dot = false }: { entry: AccountEntry; now: Date; dot?: boolean }) {
  const connection = connectionOf(entry)
  const left = loginLeft(entry.loginExpiresAt, now)
  const accounts = useLive().state?.account?.accounts ?? []
  const same = accounts.find((each) => each.key === entry.longToken?.sameAs && each.longToken === undefined)
  const tip = (
    <>
      <span className="tip__head">{agentLabel(entry.agent)}</span>
      <span>{t.account.connection(t.account.connections[connection])}</span>
      {!paysPerToken(entry) && entry.loginExpiresAt !== null && !left.renew && !entry.needsLogin && <>
        <span>{t.account.expiry(left.text)}</span>
        <span className="tip__muted">{loginWindowTip(entry.loginExpiresAt, now)}</span>
      </>}
      {entry.longToken !== undefined && <span>{tokenTip(entry.longToken, same === undefined ? undefined : accountName(same, accounts))}</span>}
      {entry.cloud !== undefined && <span>{t.account.cloudTip}</span>}
      {entry.cloud?.cloud === 'bedrock' && <span>{t.account.cloudBedrockTip}</span>}
      {entry.cloud?.project !== undefined && <span>{t.account.cloudProject(entry.cloud.project)}</span>}
      {entry.cloud?.shortLived === true && <span>{t.account.cloudShortLived[entry.cloud.cloud]}</span>}
      {entry.configPending && <span className="tip__muted">{t.account.configPending}</span>}
    </>
  )
  return (
    <Tipped className={dot ? 'account-mark account-mark--dot' : 'account-mark'} tip={tip} align="start" focusable>
      {dot && <span className="accounts__dot" />}
      <span className="account-mark__agent">
        <AgentIcon agent={entry.agent} />
      </span>
    </Tipped>
  )
}

/** The account's folder under its name in a row: two accounts alike in everything else differ by it (BTN-2588). */
export function AccountFolder({ folder }: { folder: string }) {
  return (
    <span className="account-folder" title={t.account.folder(folder)}>
      <FolderIcon />
      <span className="account-folder__name">{folder}</span>
    </span>
  )
}

/**
 * The word of the card's head after the name: the plan of a subscription (`pro`, `free`), "API key" for a key, a cloud
 * account's region or, on Foundry, which has none, its resource; else none.
 */
export function planText(entry: AccountEntry): string | null {
  if (entry.cloud !== undefined) {
    if (entry.cloud.region !== null) return t.account.cloudRegion(entry.cloud.region)
    return entry.cloud.resource === undefined ? null : t.account.cloudResource(entry.cloud.resource)
  }
  if (entry.apiKey) return t.account.connections.apiKey
  if (entry.longToken !== undefined) return t.account.longToken
  return entry.status?.subscriptionType ?? null
}

export function AgentIcon({ agent }: { agent: string }) {
  if (agent === OPENCODE) return <OpenCodeIcon />
  if (agent === COPILOT) return <CopilotIcon />
  return agent === CODEX ? <CodexIcon /> : agent === CLAUDE ? <ClaudeIcon /> : <span className="accounts__dot" />
}

/** An agent card's hint (`providerHint`): its sentence, or its ways to sign in as a tag each. */
export function ProviderHint({ provider, className }: { provider: Provider; className: string }) {
  const hint = providerHint(provider)
  if (typeof hint === 'string') return <span className={className}>{hint}</span>
  return (
    <span className={`${className} provider-ways`}>
      {hint.map((way) => (
        <span key={way} className="tag">
          {way}
        </span>
      ))}
    </span>
  )
}

/** Why an account without limits has none, as one sentence; null when it has them or pays from a key. */
export function staleText(entry: AccountEntry): string | null {
  // A folder whose Copilot is off says so in its own line.
  if (spendsByKey(entry) || entry.limits !== null || entry.usage.state !== 'stale' || copilotOff(entry)) return null
  return `${t.account.noLimits}${staleNote(entry.usage.reason)}`
}

interface NameProps {
  entry: AccountEntry
  /** Every account of the view, so that two folders without a name or an e-mail are numbered apart. */
  accounts: AccountEntry[]
  /** In one weight, without the e-mail's domain dimmed. */
  whole?: boolean
  /** The card's way: a click turns the name into a field that renames the account (`account/name`). */
  send?: Send
  sending?: boolean
}

const NAME_LENGTH = 80

/**
 * The name with the e-mail's domain dimmed, so that a column of accounts reads by the part that differs. Renamed, as
 * the project's name: Enter or leaving the field saves, Esc gives up, empty goes back to the default name. Only the
 * name in `state/account.json` changes, never the folder.
 */
export function AccountName({ entry, accounts, whole = false, send, sending = false }: NameProps) {
  const [text, setText] = useState<string | null>(null)
  // Esc and Enter end the edit before the field's blur does; the blur then has nothing left to save.
  const editing = useRef(false)
  const name = accountName(entry, accounts)
  const at = entry.name === null && !whole ? name.lastIndexOf('@') : -1
  const shown = (
    <>
      {at > 0 ? <span className="accounts__local">{name.slice(0, at)}</span> : name}
      {at > 0 && <span className="accounts__domain">{name.slice(at)}</span>}
    </>
  )
  if (send === undefined) {
    return (
      <span className="accounts__email" title={name}>
        {shown}
      </span>
    )
  }
  const finish = (save: boolean) => {
    if (!editing.current) return
    editing.current = false
    const next = text?.trim() ?? ''
    setText(null)
    if (save && next !== (entry.name ?? '')) void send('account/name', { account: entry.key, name: next })
  }
  if (text === null) {
    return (
      <button
        type="button"
        className="accounts__email accounts__rename"
        title={t.account.rename(name)}
        disabled={sending}
        onClick={() => {
          editing.current = true
          setText(entry.name ?? '')
        }}
      >
        {shown}
      </button>
    )
  }
  return (
    <input
      className="accounts__name-input"
      autoComplete="off"
      aria-label={t.account.keyName}
      placeholder={accountName({ ...entry, name: null }, accounts)}
      maxLength={NAME_LENGTH}
      autoFocus
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        finish(event.key === 'Enter')
      }}
    />
  )
}

interface NotesProps {
  entry: AccountEntry
  view: AccountView
  now: Date
  sending: boolean
  send: Send
  /**
   * The card's way: the actions go to its foot (`NoteActions`), why there are no limits to their cells, a configuration
   * on its way to the mark's tip, a failed check is one short line with the error on pointing.
   */
  bare?: boolean
  /** The drawer's way: as `bare`, but the actions stay next to their lines. */
  quiet?: boolean
}

/**
 * Why the folder holds an account it should not: one another folder of its agent holds too, or another than the one it
 * is named after (BTN-528). Null when neither.
 */
export function signInMixup(entry: AccountEntry, accounts: AccountEntry[]): { text: string; short: string } | null {
  const email = entry.status?.email ?? null
  if (entry.formerEmail != null && email !== null && !entry.needsLogin) {
    return { text: t.account.formerOwner(entry.formerEmail, email), short: t.account.formerOwnerShort(entry.formerEmail) }
  }
  const holder = sameAccountAs(entry, accounts)
  if (holder === null) return null
  const folderOf = (each: AccountEntry) => (each.global ? globalFolder(each.agent) : each.key)
  return { text: t.account.sameAccount(folderOf(entry), folderOf(holder)), short: t.account.sameAccountShort(folderOf(entry), folderOf(holder)) }
}

/** Limits unread because the sign-in ran out while the folder still reads signed in: a new sign-in gets them back. */
const signInRunOut = ({ usage }: AccountEntry): boolean => usage.reason?.code === 'usage.chatGptExpired' || usage.reason?.code === 'usage.copilotSignIn'

/** Whether the hub's row says so: not where another line of the row already gives the way to a new sign-in. */
export function runOutShown(entry: AccountEntry, accounts: AccountEntry[], now: Date): boolean {
  return !entry.needsLogin && !loginLeft(entry.loginExpiresAt, now).renew && signInMixup(entry, accounts) === null &&
    entry.longToken === undefined && entry.terminalLogin === undefined && signInRunOut(entry)
}

/** A sign-in's time left, the window it may end in on pointing. */
export function SignInLeft({ expiresAt, now }: { expiresAt: string; now: Date }) {
  return <Tipped inline tip={loginWindowTip(expiresAt, now)} align="start" focusable>{t.account.expiry(loginLeft(expiresAt, now).text)}</Tipped>
}

/** The button that signs the account in again, "Renew" unless `again` ("Sign in"); null where a new sign-in is no fix or not asked for. */
function signInFix(entry: AccountEntry, view: AccountView, now: Date): { again: boolean } | null {
  // A folder on a long token has no sign-in to renew: its fix is a new token (BTN-1005).
  if (goKeyExpired(entry.usage) || paysPerToken(entry) || entry.longToken !== undefined || entry.terminalLogin !== undefined) return null
  const left = loginLeft(entry.loginExpiresAt, now)
  const revoked = chatGptRevoked(entry)
  if (!left.renew && !entry.needsLogin && !revoked && !signInRunOut(entry) && signInMixup(entry, view.accounts) === null) return null
  // A folder holding the wrong account signs in again, it renews nothing; neither does a revoked one.
  return { again: entry.needsLogin || !left.renew || revoked }
}

/** The exceptions of an account, each with its action:sign-in needed or ending, removal pending, configuration pending, a failed check. */
export function AccountNotes({ entry, view, now, sending, send, bare = false, quiet = false }: NotesProps) {
  const left = loginLeft(entry.loginExpiresAt, now)
  const actions = (button: ReactNode) => (bare ? null : button)
  const brief = bare || quiet
  const stale = staleText(entry)
  const held = launchBlock(view, entry.key)
  const spendAt = entry.spendingLimit?.resetsAt == null ? null : formatMoment(entry.spendingLimit.resetsAt, now)
  const mixup = signInMixup(entry, view.accounts)
  const goExpired = goKeyExpired(entry.usage)
  // A folder on a long token has no sign-in to renew: its fix is a new token (BTN-1005).
  const signsIn = !paysPerToken(entry) && entry.longToken === undefined
  const token = entry.longToken === undefined ? null : tokenProblem(entry.longToken, now)
  // A revoked ChatGPT sign-in reads signed in: its own line, unless the sign-in's line already gives the button.
  const revoked = signsIn && !entry.needsLogin && !left.renew && chatGptRevoked(entry)
  const runOut = runOutShown(entry, view.accounts, now)
  // A greyed "Sign in" says why in the line that asks for it, once; "Renew" keeps it to its tip (BTN-2265).
  const blocked = signInFix(entry, view, now)?.again === true ? renewBlock(view, entry.key) : null
  const greyed = (line: string) => (blocked === null ? line : `${line}. ${say(loginBlockNotice(blocked))}`)

  return (
    <>
      {!brief && !goExpired && !runOut && stale !== null && <p className="accounts__state">{stale}</p>}
      {runOut && (
        <div className="accounts__problem">
          <span>{greyed(say(entry.usage.reason!))}</span>
          {entry.apiKey ? entry.keyReplaceable === true && actions(<ReplaceKeyButton entry={entry} view={view} sending={sending} />)
            : signsIn && actions(<RenewButton entry={entry} view={view} sending={sending} send={send} again />)}
        </div>
      )}
      {goExpired && (
        <div className="accounts__problem">
          <span>{say(entry.usage.reason!)}</span>
          {entry.keyReplaceable === true && actions(<ReplaceKeyButton entry={entry} view={view} sending={sending} />)}
        </div>
      )}
      {entry.worksIn !== undefined && <p className="accounts__state">{t.account.worksIn(agentLabel(entry.agent))}</p>}
      {entry.status?.loggedIn === null && <p className="accounts__state">{t.account.authUnknownNote}</p>}
      {mixup !== null && (
        <div className="accounts__problem">
          <span>{entry.needsLogin ? mixup.text : greyed(mixup.text)}</span>
          {!left.renew && actions(<RenewButton entry={entry} view={view} sending={sending} send={send} again />)}
        </div>
      )}
      {(held?.code === 'account.extraFree' || held?.code === 'account.planLapsed' || held?.code === 'account.copilotOff') && <p className="accounts__problem">{say(held)}</p>}
      {(entry.usage.reason?.code === 'usage.chatGptSpendCap' || entry.usage.reason?.code === 'usage.claudeSpendLimit') && <p className="accounts__problem">{say(entry.usage.reason)}</p>}
      {entry.spendingLimit != null && (
        <Tipped className="accounts__problem" tip={t.session.spendWait(spendAt)} align="start" focusable>
          {t.session.spendUntil(spendAt)}
        </Tipped>
      )}
      {entry.apiKey && entry.needsLogin && (
        <div className="accounts__problem">
          <span>{keyWord(entry) === 'token' ? t.account.tokenLost : t.account.apiKeyLost}</span>
          {entry.keyReplaceable === true && actions(<ReplaceKeyButton entry={entry} view={view} sending={sending} />)}
        </div>
      )}
      {token !== null && (
        <div className="accounts__problem">
          <span>{token}</span>
          {entry.keyReplaceable === true && actions(<ReplaceKeyButton entry={entry} view={view} sending={sending} />)}
        </div>
      )}
      {signsIn && entry.needsLogin && entry.terminalLogin !== undefined && (
        <div className="accounts__problem accounts__problem--command">
          <span>{t.account.terminalLogin(entry.terminalLogin.startsWith('cmd ') ? 'cmd' : 'sh')}</span>
          <CommandBlock command={entry.terminalLogin} />
        </div>
      )}
      {!goExpired && signsIn && (left.renew || entry.needsLogin) && entry.terminalLogin === undefined && (
        <div className="accounts__problem">
          {entry.needsLogin || entry.loginExpiresAt === null ? <span>{entry.needsLogin ? greyed(t.account.needsLogin) : t.account.expiry(left.text)}</span>
            : <SignInLeft expiresAt={entry.loginExpiresAt} now={now} />}
          {actions(<RenewButton entry={entry} view={view} sending={sending} send={send} />)}
        </div>
      )}
      {revoked && (
        <div className="accounts__problem">
          <span>{mixup === null ? greyed(t.account.signInRevoked) : t.account.signInRevoked}</span>
          {actions(<RenewButton entry={entry} view={view} sending={sending} send={send} />)}
        </div>
      )}
      {entry.removing && (
        <div className="accounts__problem">
          <span>
            {t.account.removing}
            {entry.sessions.length > 0 ? t.account.removingAlive(entry.sessions.join(', ')) : ''}
          </span>
          {actions(<KeepButton entry={entry} sending={sending} send={send} />)}
        </div>
      )}
      {!brief && entry.configPending && <p className="accounts__state">{t.account.configPending}</p>}
      {entry.error !== null &&
        (brief ? (
          <Tipped className="accounts__state accounts__state--tipped" tip={say(entry.error)} align="start" focusable>
            {t.account.checkFailedShort}
          </Tipped>
        ) : (
          <p className="accounts__state">{t.account.checkFailed(say(entry.error))}</p>
        ))}
    </>
  )
}

/** The buttons `AccountNotes` leaves out when `bare`: renew the sign-in, replace a refused key, keep a folder being removed. */
export function NoteActions({ entry, view, now, sending, send }: Omit<NotesProps, 'bare' | 'quiet'>) {
  const goExpired = goKeyExpired(entry.usage)
  const fix = signInFix(entry, view, now)
  return (
    <>
      {fix !== null && <RenewButton entry={entry} view={view} sending={sending} send={send} again={fix.again} />}
      {((entry.apiKey && (entry.needsLogin || signInRunOut(entry))) || goExpired || (entry.longToken !== undefined && tokenProblem(entry.longToken, now) !== null)) && entry.keyReplaceable === true && <ReplaceKeyButton entry={entry} view={view} sending={sending} />}
      {entry.removing && <KeepButton entry={entry} sending={sending} send={send} />}
    </>
  )
}

/** Greyed while a chain holds the active account, with why on pointing or focus. */
function RenewButton({ entry, view, sending, send, again: wrong = false }: Omit<NotesProps, 'now' | 'bare'> & { again?: boolean }) {
  const held = renewBlock(view, entry.key)
  // A folder holding the wrong account signs in again, it renews nothing; neither does a revoked one.
  const again = entry.needsLogin || wrong || chatGptRevoked(entry)
  const open = useOpenSignIn()
  const label = again ? t.account.login : t.account.renew
  // Short on the button, next to the "sign-in: 4d" it renews; the full name is for screen readers.
  const name = again ? undefined : t.account.renewFull
  if (held !== null) {
    return (
      <Tipped className="account__actions" tip={say(loginBlockNotice(held))} align="start">
        <button type="button" className="button button--small" aria-disabled="true" aria-label={name}>
          {label}
        </button>
      </Tipped>
    )
  }
  return (
    <button
      type="button"
      className="button button--small"
      aria-label={name}
      disabled={sending || view.login !== null}
      onClick={() => open({ on: HUB_PLACE, agent: entry.agent, folder: entry.key, account: accountName(entry, view.accounts) })}
    >
      {label}
    </button>
  )
}

/** The fix of a refused key next to its line: the same window as the ⋯ menu's item. */
function ReplaceKeyButton({ entry, view, sending }: Pick<NotesProps, 'entry' | 'view' | 'sending'>) {
  const open = useOpenSignIn()
  return (
    <button type="button" className="button button--small" disabled={sending}
      onClick={() => open({ on: HUB_PLACE, agent: entry.agent, folder: entry.key, account: accountName(entry, view.accounts), ...(entry.longToken !== undefined && { sign: 'token' }) })}>
      {t.account.replaceKey[keyWord(entry)]}
    </button>
  )
}

export function KeepButton({ entry, sending, send }: Pick<NotesProps, 'entry' | 'sending' | 'send'>) {
  return (
    <button type="button" className="button button--small" disabled={sending} onClick={() => void send('account/keep', { account: entry.key })}>
      {t.account.keep}
    </button>
  )
}

/**
 * Through what a Claude account's new sessions run, by `execution.claude`: a quiet line, since the setting on /settings
 * decides it; a subscription account carries Anthropic's rule on the Agent SDK in the tip.
 */
export function TransportNote({ entry, brief = false }: Pick<NotesProps, 'entry'> & { brief?: boolean }) {
  const { transport } = entry
  if (transport === undefined || entry.removing) return null
  return (
    <Tipped
      className="accounts__state accounts__state--tipped"
      tip={
        <>
          <p>{t.account.transportWhere}</p>
          {transport === 'sdk' && !paysPerToken(entry) && <p>{t.account.transportTerms}</p>}
        </>
      }
      align="start"
      focusable
    >
      {brief ? t.account.transportShort[transport] : t.account.transportVia(t.account.transport[transport])}
    </Tipped>
  )
}

function staleNote(reason: Notice | null): string {
  return reason === null ? t.account.staleExpired : t.account.staleBusy
}

export function removeQuestion(entry: AccountEntry): string {
  if (entry.global) return t.addAccount.removeGlobal
  const sessions = entry.sessions.join(', ')
  if (paysPerToken(entry)) return sessions === '' ? t.account.removeKeyNow : t.account.removeKeyWhenDone(sessions)
  return sessions === '' ? t.account.removeNow : t.account.removeWhenDone(sessions)
}

export function loginHeading({ login, accounts }: AccountView): string {
  if (login === null) return t.account.add
  if (login.target === null) return t.account.loginNew
  const target = accounts.find((entry) => entry.key === login.target)
  return t.account.loginTo(target === undefined ? login.target : accountName(target, accounts))
}

/** What a dialog with the sign-in focuses first: the link, else the code field, else its first button — not the ×. */
export const LOGIN_FOCUS = '.login-rows__link, .account__input, .account__actions button'

interface StepsProps {
  login: AccountLogin
  /** A device sign-in, Codex's or OpenCode's: its one-time code goes on the sign-in page, so no code field. */
  device: boolean
  sending: boolean
  send: Send
  /** Whose account to sign in with, when one is picked (BTN-2678). */
  who?: SignInAccount | null
}

/**
 * The sign-in through an agent's CLI as numbered rows — open the link, sign in, the code — the current one marked; a
 * failed one gives its error and "Try again" instead. The way out is the dialog's own.
 */
export function LoginSteps(props: StepsProps) {
  // "Try again" brings a new sign-in into the same rows: its steps start afresh (EKR-190).
  return <SignInRows key={props.login.startedAt} {...props} />
}

function SignInRows({ login, device, sending, send, who = null }: StepsProps) {
  const { state } = useLive()
  const [code, setCode] = useState('')
  const [opened, setOpened] = useState(false)
  const [copied, setCopied] = useState(false)
  // A sent code empties the field before the state says `codeSent`: without it the step falls back meanwhile (BTN-1831).
  const [sent, setSent] = useState(false)
  // What was pasted is no code the CLI would take: it stays in the field, unsent (BTN-2706).
  const [problem, setProblem] = useState<PastedCodeProblem | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const link = useRef<HTMLAnchorElement>(null)
  // The CLI's own link: no code, but a browser of the service's computer only (BTN-1292).
  const local = device ? undefined : login.localUrl
  const linked = login.urls.length > 0 || local !== undefined
  const awaitingOther = local !== undefined && login.urls.length === 0
  const [gaveUp, setGaveUp] = useState(false)
  // A device sign-in whose code was not read keeps its output open: the code is only there.
  const outputOpen = device && login.deviceCode === null

  useEffect(() => {
    if (!awaitingOther) return
    const timer = window.setTimeout(() => setGaveUp(true), OTHER_LINK_WAIT_MS)
    return () => window.clearTimeout(timer)
  }, [awaitingOther])

  // The dialog opens before the CLI prints the link and focuses the code field meanwhile; the link, once there, goes first.
  useEffect(() => {
    if (linked) link.current?.focus()
  }, [linked, local])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const wrong = login.agent === CLAUDE ? pastedCodeProblem(code) : null
    setProblem(wrong)
    // Selected, so that the next paste takes its place.
    if (wrong !== null) return field.current?.select()
    if (!(await send('account/code', { code }))) return
    setSent(true)
    setCode('')
  }

  if (login.error !== null) {
    // Refused for its account: the CLI's output ends in a sign-in that went through, so it says when it was written.
    const refused = accountRefused(login)
    const here = tokenHere(login.error)
    const missing = Object.entries(CLI_MISSING).find(([, code]) => code === login.error?.code)?.[0]
    return (
      <>
        <p className="notice notice--error">{missing ? say(login.error).split('\n\n')[0] : say(login.error)}</p>
        {missing && <CommandBlock command={installCommand(missing, state?.platform ?? '')} />}
        <div className="account__actions">
          <button type="button" className="button" disabled={sending} onClick={() => void send('account/cancel')}>
            {t.common.close}
          </button>
          <button type="button" className={`button${here === null ? ' button--primary' : ''}`} disabled={sending} onClick={() => void send(...retryBody(login))}>
            {refused ? t.addAccount.otherAccount : t.common.retry}
          </button>
          {here !== null && (
            <button type="button" className="button button--primary" disabled={sending} onClick={() => void send('account/tokenKeep')}>
              {t.addAccount.keepFor(here.account)}
            </button>
          )}
        </div>
        {login.output !== '' && <Output text={login.output} label={refused ? t.addAccount.outputBeforeCheck : undefined} />}
      </>
    )
  }

  // A focus alone is no step: the dialog puts it on the code field by itself.
  const row = loginRow(login, { opened, coding: copied || sent || code.trim() !== '' })
  const at = (each: LoginRow) => ({ className: `login-rows__row${each === row ? ' login-rows__row--on' : ''}`, 'aria-current': each === row ? ('step' as const) : undefined })
  const checking = login.checking === true
  const hint = checking ? t.addAccount.sign.checking : device ? t.addAccount.picksUp : login.codeSent ? t.account.codeSent : local !== undefined ? t.account.localHint : null
  return (
    <>
      <ol className="login-rows">
        <li {...at('open')}>
          <span className="login-rows__label">{t.addAccount.rows.open}</span>
          {login.urls.length === 0 && local === undefined ? (
            <span className="login-rows__wait">{t.account.waitingLink}</span>
          ) : (
            <span className="login-rows__links">
              {local !== undefined && (
                <a
                  ref={link}
                  className="button button--primary login-rows__link"
                  href={local}
                  target="_blank"
                  rel="noreferrer"
                  title={t.account.thisComputerTip}
                  onClick={() => setOpened(true)}
                  onAuxClick={() => setOpened(true)}
                >
                  {t.account.thisComputer} ↗
                </a>
              )}
              {login.urls.map((url, index) => (
                <a
                  key={url}
                  ref={index === 0 && local === undefined ? link : undefined}
                  className="button login-rows__link"
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => setOpened(true)}
                  onAuxClick={() => setOpened(true)}
                >
                  {local !== undefined && login.urls.length === 1 ? t.account.otherDevice : new URL(url).host} ↗
                </a>
              ))}
              {awaitingOther && !gaveUp && (
                <button type="button" className="button" disabled>
                  {t.account.otherDevice} <span className="login-rows__pending">↗</span>
                </button>
              )}
            </span>
          )}
        </li>
        <li {...at('signIn')}>
          <span className="login-rows__label">{who === null ? t.addAccount.rows.signIn : who.email === null ? t.addAccount.rows.signInNamed(who.name) : t.addAccount.rows.signInAs(who.email)}</span>
          {login.as !== undefined && <span className="login-rows__wait">{t.account.loginOwnOnly}</span>}
        </li>
        <li {...at('code')}>
          <span className="login-rows__label">{device ? t.addAccount.rows.deviceCode : t.addAccount.rows.code}</span>
          {device ? (
            login.deviceCode !== null && <DeviceCode key={login.deviceCode} code={login.deviceCode} onCopy={() => setCopied(true)} />
          ) : (
            <form className="login-rows__code" onSubmit={(event) => void submit(event)}>
              <FieldStrip line={problem === null ? null : { tone: 'error', text: t.account.codeProblem[problem] }} fold wide>
                <input
                  ref={field}
                  className="account__input"
                  value={code}
                  onChange={(event) => {
                    setCode(event.target.value)
                    setProblem(null)
                  }}
                  placeholder={t.account.code}
                  aria-label={t.account.code}
                  aria-invalid={problem !== null}
                  autoComplete="off"
                  spellCheck={false}
                  disabled={checking}
                />
              </FieldStrip>
              <button type="submit" className="button" disabled={sending || checking || code.trim() === ''}>
                {t.account.send}
              </button>
            </form>
          )}
        </li>
      </ol>
      {hint !== null && <p className="login-rows__state">{hint}</p>}
      {login.output !== '' && <Output text={login.output} open={outputOpen} />}
    </>
  )
}

/** A device sign-in's one-time code, large and apart from the CLI output, with a button that copies it. */
function DeviceCode({ code, onCopy }: { code: string; onCopy: () => void }) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), COPIED_MS)
    return () => window.clearTimeout(timer)
  }, [copied])

  const copy = async (event: MouseEvent<HTMLButtonElement>) => {
    const place = event.currentTarget.parentElement
    try {
      await navigator.clipboard.writeText(code)
    } catch {
      // Plain HTTP from another host has no clipboard API: copy the old way, from a field next to the button.
      const area = document.createElement('textarea')
      area.value = code
      place?.append(area)
      area.select()
      document.execCommand('copy')
      area.remove()
    }
    setCopied(true)
    onCopy()
  }

  return (
    <div className="account__device-row">
      <code className="account__device-code" aria-label={t.account.deviceCode}>
        {code}
      </code>
      <button type="button" className="button" onClick={(event) => void copy(event)}>
        {copied ? t.account.codeCopied : t.account.copyCode}
      </button>
    </div>
  )
}

export function Output({ text, open = false, label = t.account.output }: { text: string; open?: boolean; label?: string }) {
  return (
    <Fold className="account__output" defaultOpen={open} summary={label}>
      {() => (
        <>
          <pre>{text}</pre>
        </>
      )}
    </Fold>
  )
}
