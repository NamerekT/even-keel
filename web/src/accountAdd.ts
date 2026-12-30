import type { AccountEntry, AccountLogin, AccountView } from '../../src/account/model.js'
import { NO_SIGN_IN } from '../../src/agent/providers.js'
import type { Notice, NoticeParams } from '../../src/notice/notice.js'
import { PROVIDERS, type Provider } from './accounts.js'
import { cloudDirty, type CloudDraft } from './cloudDraft.js'
import { t } from './i18n/index.js'
import { HUB_PLACE, withSignIn } from './signin/target.js'

/** What an agent's card says under its name: a sentence, or for OpenCode its ways to sign in, drawn as tags (BTN-1380). */
export const providerHint = (provider: Provider): string | readonly string[] => provider === 'opencode'
  ? (['chatgpt', 'copilot', 'go', 'free', 'apiKey'] as const).map(way => t.addAccount.way.opencode[way].title)
  : t.account.providerHints[provider]

/** How a way adds the account: a sign-in through the agent's CLI, a folder placed at once, a key checked first, or a cloud checked by one turn. */
export type WayKind = 'login' | 'instant' | 'key' | 'cloud'

export interface Way {
  id: string
  kind: WayKind
  /** The `method` of `account/add` (`SIGN_INS`), for an agent with several ways. */
  method?: string
}

/** The ways to add an account of each provider, the one offered first at the top; no Agent SDK — it is how a folder runs, not how it signs in. */
export const WAYS: Record<Provider, readonly Way[]> = {
  claude: [
    { id: 'subscription', kind: 'login' },
    { id: 'apiKey', kind: 'key' },
    { id: 'cloud', kind: 'cloud' },
  ],
  codex: [
    { id: 'subscription', kind: 'login' },
    { id: 'apiKey', kind: 'key' },
  ],
  opencode: [
    { id: 'chatgpt', kind: 'login', method: 'chatgpt' },
    { id: 'copilot', kind: 'login', method: 'copilot' },
    { id: 'go', kind: 'key' },
    { id: 'free', kind: 'instant', method: NO_SIGN_IN },
    { id: 'apiKey', kind: 'key' },
  ],
  copilot: [
    { id: 'machine', kind: 'instant', method: NO_SIGN_IN },
    { id: 'token', kind: 'key' },
  ],
}

/** What is typed for one provider; the key stays in the page's memory only, never in the address or the storage. */
export interface Draft {
  name: string
  key: string
  /** The way last picked, so coming back to the provider finds it again. */
  way: string
  /** The cloud way's fields (BTN-822). */
  cloud?: CloudDraft
  /** How a Claude subscription signs in (BTN-1005): the CLI's full sign-in, the default, or a long token of `claude setup-token`. */
  sign?: Sign
  /** The long token typed, apart from the key of the key way. */
  token?: string
  /** The folder with a full sign-in the token is said to be of. */
  sameAs?: string
}

export const SIGNS = ['full', 'token'] as const
export type Sign = (typeof SIGNS)[number]

/** A Claude subscription has two sign-ins to pick from; any other way has one. */
export function signsOf(provider: Provider, way: Way): boolean {
  return provider === 'claude' && way.id === 'subscription'
}

/** The way is a Claude subscription on a long token: a token checked first, not a sign-in through the CLI. */
export function onToken(provider: Provider, way: Way, draft: Draft): boolean {
  return signsOf(provider, way) && draft.sign === 'token'
}

/** The folders a long token can be said to be of: Claude subscriptions with a full sign-in, run out or not. */
export function sameChoices(accounts: AccountEntry[]): AccountEntry[] {
  return accounts.filter((entry) => entry.agent === 'claude' && !entry.apiKey && entry.cloud === undefined && entry.longToken === undefined)
}

/** The picked folder the token goes into (BTN-2564); the shared `~/.claude` takes none, the apps share it. */
export function intoFolder(draft: Draft, choices: AccountEntry[]): AccountEntry | undefined {
  const same = choices.find((entry) => entry.key === draft.sameAs)
  return same?.global === true ? undefined : same
}

/** The body of `account/token`; a folder picked earlier and gone since is left out. */
export function tokenBody(draft: Draft, choices: AccountEntry[]): Record<string, unknown> {
  const sameAs = choices.find((entry) => entry.key === draft.sameAs)?.key
  return { name: draft.name, token: draft.token ?? '', ...(sameAs !== undefined && { sameAs }) }
}

export type Drafts = Partial<Record<Provider, Draft>>

/** Whether closing loses something typed: a name, a key, a long token or a cloud's secret; a picked way alone is not worth asking about. */
export function dirty(drafts: Drafts): boolean {
  return Object.values(drafts).some((draft) => draft.name.trim() !== '' || draft.key.trim() !== '' || (draft.token ?? '').trim() !== '' || cloudDirty(draft.cloud))
}

/** Where an address of the old add page goes: the accounts list with the window, its key connection as the provider's key way. */
export function legacyAdd(search: URLSearchParams): string {
  const provider = PROVIDERS.find((each) => each === search.get('provider'))
  const way = provider === undefined || search.get('connection') !== 'apiKey' ? undefined : WAYS[provider].find((each) => each.kind === 'key' && each.id !== 'go')?.id
  return `/accounts${withSignIn('', { ...(provider !== undefined && { agent: provider, on: HUB_PLACE }), ...(way !== undefined && { way }) })}`
}

export type LoginRow = 'open' | 'signIn' | 'code'

/**
 * The step of a running sign-in to mark, by what the person did here: the link opened, the code typed or copied.
 * The sign-in itself happens on another site, so it is the step between the two.
 */
export function loginRow(login: AccountLogin, done: { opened: boolean; coding: boolean }): LoginRow {
  if (login.urls.length === 0 && login.localUrl === undefined) return 'open'
  if (done.coding || login.codeSent) return 'code'
  return done.opened ? 'signIn' : 'open'
}

export type PastedCodeProblem = 'incomplete' | 'localAddress' | 'address' | 'verification'

/**
 * Why `claude` would ask for the paste again instead of taking it, its code being `code#state` (BTN-2706): on these it
 * only says so in its terminal and waits on, in `auth login` and `setup-token` alike. null — the CLI takes it.
 */
export function pastedCodeProblem(pasted: string): PastedCodeProblem | null {
  const text = pasted.trim()
  if (/^https?:\/\//i.test(text)) return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?![\w.-])/i.test(text) ? 'localAddress' : 'address'
  if (/^\d[\d\s]*$/.test(text)) return 'verification'
  const [code, state] = text.split('#')
  return code && state ? null : 'incomplete'
}

/** The accounts that came since the mark taken before an add, to light up on the list; none without a mark. */
export function freshKeys(before: ReadonlySet<string> | null, keys: string[]): string[] {
  return before === null ? [] : keys.filter((key) => !before.has(key))
}

/**
 * How many history entries the dialog's own steps pushed over its page, from the entry's state (`{ adding }`): closing
 * goes back over them, so the browser's Back does not open it again. 0 — the address was opened as it is.
 */
export function addDepth(state: unknown): number {
  const adding = (state as { adding?: unknown } | null)?.adding
  return typeof adding === 'number' && Number.isInteger(adding) && adding > 0 ? adding : 0
}

export type CliSignIn = NonNullable<NonNullable<AccountView['globalCheck']>['account']>

/**
 * The machine's CLI sign-in the dialog offers to add: the check's find for this provider, or the one taken by "Use this
 * sign-in", which stays from the click until the dialog closes — the service clears its check before the command answers
 * (BTN-1940), and a refusal stands under the sign-in it was about. A new account's ways (`newAccount`) show none.
 */
export function cliShown(held: { agent: string; account: CliSignIn } | null, check: AccountView['globalCheck'], provider: Provider | null, newAccount: boolean, checked: boolean): CliSignIn | null {
  if (provider === null || newAccount) return null
  if (held?.agent === provider) return held.account
  return checked && check?.agent === provider ? check.account : null
}

/**
 * A sign-in Even Keel refused for its account or plan once the CLI had signed in: the CLI output ends in its success,
 * and only another account makes a new try worth it.
 */
export function accountRefused(login: AccountLogin): boolean {
  const code = login.error?.code
  return code === 'account.secondFree' || code === 'account.sameFree' || code === 'account.alreadyAdded' || code === 'account.tokenOtherAccount' || code === 'account.tokenAccountHere'
}

/** A token refused as of an account already here (BTN-2711): that account and the folder the token may still go into. */
export function tokenHere(notice: Notice | null): NoticeParams<'account.tokenAccountHere'> | null {
  return notice?.code === 'account.tokenAccountHere' ? (notice.params as NoticeParams<'account.tokenAccountHere'>) : null
}
