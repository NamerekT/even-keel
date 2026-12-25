import type { ConsentCard } from './consents.js'
import { coversSite, type SiteRules } from './sites.js'

/** What waits for a person's yes on a foreign site, by the card it brings (`docs/browser/consent.md`); a secret has no switch. */
export interface Asks {
  /** A foreign site opens (`browser.askForeign`). */
  open: boolean
  /** A button says one of the words (`browser.askRisky`). */
  press: boolean
  /** A step sends what its button did not name (`browser.askSend`). */
  send: boolean
  /** Files are given to a site (`browser.askFiles`). */
  file: boolean
}

export interface AskSettings {
  browserAskForeign?: boolean
  browserAskRisky?: boolean
  browserAskSend?: boolean
  browserAskFiles?: boolean
}

/** A hub of an earlier version sends none of them: each is then what it is by default. */
export const asksOf = ({ browserAskForeign, browserAskRisky, browserAskSend, browserAskFiles }: AskSettings): Asks => ({
  open: browserAskForeign === true,
  press: browserAskRisky !== false,
  send: browserAskSend !== false,
  file: browserAskFiles !== false,
})

/** Whether what the card waits for would not be asked about any more: the settings changed while it stood. */
export function needless({ kind, site }: Pick<ConsentCard, 'kind' | 'site'>, { rules, asks }: { rules: SiteRules; asks: Asks }): boolean {
  if (kind === 'secret') return false
  return !asks[kind] || coversSite(rules.own, site) || (kind === 'open' && coversSite(rules.allowed, site))
}
