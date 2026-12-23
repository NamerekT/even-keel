import type { AccountEntry, AccountView } from '../../../src/account/model.js'
import type { RateLimits } from '../../../src/limits/model.js'
import { dateless, resetsOfList, type LimitReset, type ResetSpan } from '../../../src/limits/resets.js'
import type { EvenKeelState } from '../../../src/state.js'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const FULL: ResetSpan[] = ['fiveHour', 'sevenDay', 'model']

const inMs = (ms: number) => new Date(Date.now() + ms).toISOString()
const reset = (clears: ResetSpan[], ms: number): LimitReset => ({ clears, expiresAt: inMs(ms) })

const withResets = (limits: RateLimits, list: LimitReset[]): RateLimits => ({
  ...limits,
  models: limits.models ?? { weeks: [{ model: 'Fable', usedPercentage: 0, resetsAt: null }], updatedAt: limits.updatedAt },
  resets: resetsOfList(list, new Date().toISOString()),
})

export const RESET_MODES = ['resets', 'resets-soon', 'resets-last', 'resets-unknown'] as const
export const isResetMode = (mode: string | null): mode is (typeof RESET_MODES)[number] => (RESET_MODES as readonly (string | null)[]).includes(mode)

/** `?account=resets…` (BTN-981): the first account's resets by the mode, another's far ones, a long list and none. */
export function withFakeResets(view: AccountView, limits: RateLimits, mode: (typeof RESET_MODES)[number]): AccountView {
  const first: LimitReset[] =
    mode === 'resets-soon' ? [reset(['model'], 2 * DAY + 5 * HOUR), reset(FULL, 30 * DAY)]
    : mode === 'resets-last' ? [reset(FULL, 5 * HOUR)]
    : mode === 'resets-unknown' ? dateless(2)
    : [reset(['model'], 20 * DAY), reset(FULL, 30 * DAY)]
  const far = [reset(FULL, 30 * DAY)]
  const many = Array.from({ length: 7 }, (_, index) => reset(index % 2 === 0 ? FULL : ['model'], (12 + index * 5) * DAY))
  const lists = [first, mode === 'resets-last' ? [reset(['model'], 5 * HOUR)] : far, many]
  const accounts = view.accounts.map((entry, index): AccountEntry => {
    const list = lists[index]
    return list === undefined ? entry : { ...entry, limits: withResets(entry.limits ?? limits, list) }
  })
  return { ...view, accounts }
}

/** `?chain=limitReset`: ABC's chain waits for the week of the active account, which has a full reset. */
export function withResetWait(state: EvenKeelState): EvenKeelState {
  const until = inMs(95 * 60_000)
  const { account } = state
  const spent = (limits: RateLimits): RateLimits => withResets({ ...limits, sevenDay: { usedPercentage: 100, resetsAt: until } }, [reset(FULL, 30 * DAY)])
  return {
    ...state,
    chain: { ...state.chain, active: state.chain.active.map((lane, index) => (index === 0 ? { ...lane, current: null, limitUntil: until } : lane)) },
    account: { ...account, accounts: account.accounts.map((entry) => (entry.key === account.active && entry.limits !== null ? { ...entry, limits: spent(entry.limits) } : entry)) },
  }
}
