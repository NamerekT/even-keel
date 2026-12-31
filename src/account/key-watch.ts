import type { AccountWatcherOptions, Known } from './watcher-options.js'
import { fail } from '../notice/notice.js'
import { keyProvider, type AccountHome } from './homes.js'
import { checkGoKey } from '../opencode/go.js'
import { CreditChecks } from './credit.js'
import { KeyChecks, type KeyLimit, type KeyVerdict, type ReadKeyLimit } from './keycheck.js'
import type { BalanceVerdict } from './management.js'
import { isApiKey, type ReadBalance } from './model.js'

/** What a key refused or not checked says, by whose key it is (`keyProvider`). */
const REJECTED = {
  anthropic: 'account.apiKeyRejected',
  openai: 'account.codexKeyRejected',
  openrouter: 'account.openRouterKeyRejected',
  github: 'account.copilotTokenRejected',
} as const
const UNCHECKED = {
  anthropic: 'account.apiKeyUnchecked',
  openai: 'account.codexKeyUnchecked',
  openrouter: 'account.openRouterKeyUnchecked',
  github: 'account.copilotTokenUnchecked',
} as const

/** What Even Keel knows of the accounts on a key: whether the key works, whether it can pay and what it has left. */
export class KeyWatch {
  private readonly keys: KeyChecks
  private readonly credit: CreditChecks
  /** Each OpenRouter account's balance as last read, by folder key (BTN-868, BTN-1206). */
  private readonly balances = new Map<string, ReadBalance>()
  /** The account's own key `/credits` refused, by folder key: the balance is asked of the management key until it changes. */
  private readonly ownKeyRefused = new Map<string, string>()

  constructor(private readonly options: AccountWatcherOptions, private readonly openRouter: (key: string) => boolean) {
    this.keys = new KeyChecks(options.keyCheckMs)
    this.credit = new CreditChecks(options.creditCheckMs)
  }

  rejected(key: string): boolean {
    return this.keys.rejected(key)
  }

  /** True when the next `checkKeys` asks about a key a session was just refused (`KeyChecks.refused`). */
  refused(key: string, at: string): boolean {
    return this.keys.refused(key, at)
  }

  limit(key: string): ReadKeyLimit | null {
    return this.keys.limit(key)
  }

  spendingLimit(key: string, now: Date) {
    return this.credit.spendingLimit(key, now)
  }

  balance(key: string): ReadBalance | undefined {
    return this.balances.get(key)
  }

  forget(key: string): void {
    this.keys.forget(key)
    this.credit.forget(key)
    this.options.organizations.forget(key)
    this.options.managementKeys.forget(key)
    this.balances.delete(key)
    this.ownKeyRefused.delete(key)
  }

  /**
   * The key's own limit, read between the hourly checks by a read of its spend (`readOpenRouterKey`, BTN-847); null — the
   * key has none. The page hears of a change at once.
   */
  noteKeyLimit(key: string, limit: KeyLimit | null): void {
    if (this.keys.noteLimit(key, limit, this.options.now())) this.options.onChange()
  }

  /**
   * Keeps an OpenRouter account's management key once it reads the balance (BTN-868), or removes it on an empty value;
   * a refused key or no answer is thrown and nothing is written. The page hears only that the account has one.
   */
  async setManagementKey(key: string, value: string | null): Promise<void> {
    if (this.options.homes.find(key) === undefined) throw fail('account.unknown', { key })
    if (!this.openRouter(key)) throw fail('account.managementKeyNotOpenRouter', {})
    const next = value?.trim() ?? ''
    if (next === '') {
      this.options.managementKeys.forget(key)
      if (this.ownKeyRefused.has(key)) this.balances.delete(key)
      this.options.onChange()
      return
    }
    const verdict = await this.options.readBalance(next)
    if (verdict.state === 'rejected') throw fail('account.managementKeyRejected', {})
    if (verdict.state === 'unknown') throw fail('account.managementKeyUnchecked', { reason: verdict.reason })
    this.options.managementKeys.save(key, next)
    this.balances.set(key, { usd: verdict.usd, at: this.options.now().toISOString() })
    this.options.onChange()
  }

  /** Reads the balance of an account on an OpenRouter key, between the hourly checks; the page hears of a change. */
  async readBalance(key: string): Promise<void> {
    if (!this.openRouter(key)) return
    if (await this.noteBalance(key)) this.options.onChange()
  }

  /** True when the balance changed; an answer that tells nothing, or a key replaced meanwhile, keeps the last one. */
  private async noteBalance(key: string): Promise<boolean> {
    const verdict = await this.balanceOf(key)
    if (verdict === null) return false
    if (verdict === 'none') return this.balances.delete(key)
    const at = this.options.now().toISOString()
    const before = this.balances.get(key)
    const next: ReadBalance = verdict.state === 'ok' ? { usd: verdict.usd, at } : { rejected: true, at }
    this.balances.set(key, next)
    return before === undefined || ('usd' in before ? !('usd' in next) || before.usd !== next.usd : 'usd' in next)
  }

  /**
   * The balance as the account's own key reads it, OpenRouter answering `/credits` to it too (BTN-1206), else as its
   * management key does: null — nothing learned, `none` — the own key is refused and there is no management key.
   */
  private async balanceOf(key: string): Promise<Exclude<BalanceVerdict, { state: 'unknown' }> | 'none' | null> {
    const home = this.options.homes.find(key)
    const own = home === undefined ? null : this.options.homes.apiKeyOf(home)
    if (own !== null && this.ownKeyRefused.get(key) !== own) {
      const verdict = await this.options.readBalance(own)
      if (verdict.state === 'ok') return this.options.homes.apiKeyOf(home!) === own ? verdict : null
      if (verdict.state === 'rejected') this.ownKeyRefused.set(key, own)
    }
    const managementKey = this.options.managementKeys.of(key)
    if (managementKey === undefined) return own !== null && this.ownKeyRefused.get(key) === own ? 'none' : null
    const verdict = await this.options.readBalance(managementKey)
    if (verdict.state === 'unknown' || this.options.managementKeys.of(key) !== managementKey) return null
    return verdict
  }

  /** When an API key can pay again after a credit or spending refusal at `at`; asking keeps it checked. */
  creditBackAfter(key: string, at: string, text?: string): string | null {
    return this.credit.restoredAfter(key, at, this.options.now(), text)
  }

  /** The provider's verdict on a key it takes; a refusal or no answer is thrown. */
  async accepted(agent: string, key: string, go = false): Promise<KeyVerdict & { state: 'ok' }> {
    if (go) {
      const verdict = await checkGoKey(key, 15_000)
      if (verdict.state === 'rejected') throw fail('account.goKeyRejected', {})
      if (verdict.state === 'unknown') throw fail('account.goKeyUnchecked', { reason: verdict.reason })
      return verdict
    }
    const verdict = await this.options.checkKey(agent, key)
    const provider = keyProvider(agent, key)
    if (verdict.state === 'rejected') throw fail(REJECTED[provider], {})
    if (verdict.state === 'unknown') throw fail(UNCHECKED[provider], { reason: verdict.reason })
    if (verdict.management === true) throw fail('account.openRouterManagementKey', {})
    return verdict
  }

  /** True when the verdict or the key's limit changed. */
  noteKey(key: string, verdict: KeyVerdict): boolean {
    const changed = this.keys.note(key, verdict, this.options.now())
    if (verdict.state === 'ok' && verdict.organization !== undefined && verdict.organization !== this.options.organizations.of(key)) {
      this.options.organizations.note(key, verdict.organization)
    }
    return changed
  }

  /** Asks each API account's provider about its key once per `keyCheckMs`; true when a verdict or a key's limit changed. */
  async checkKeys(known: Known[]): Promise<boolean> {
    const now = this.options.now()
    const due = known.filter(({ home, status }) => isApiKey(status) && this.keys.due(home.key, now))
    const changes = await Promise.all(
      due.map(async ({ home, openRouter }) => {
        const key = this.options.homes.apiKeyOf(home)
        if (key === null) return false
        const checked = this.options.checkKey(home.agent, key).then((verdict) => this.noteKey(home.key, verdict))
        const [noted, balance] = await Promise.all([checked, openRouter ? this.noteBalance(home.key) : false])
        return noted || balance
      }),
    )
    return changes.includes(true)
  }

  async checkCredit(homes: AccountHome[]): Promise<void> {
    const now = this.options.now()
    await Promise.all(
      this.credit.due(now).map(async (account) => {
        const home = homes.find((each) => each.key === account)
        const key = home === undefined ? null : this.options.homes.apiKeyOf(home)
        if (home === undefined || key === null) return
        const verdict = await this.options.checkCredit(home.agent, key)
        if (verdict.state === 'unknown') this.options.onError(new Error(`credit check of ${account}: ${verdict.reason}`))
        this.credit.note(account, verdict, now)
      }),
    )
  }
}
