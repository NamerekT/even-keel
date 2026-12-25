import { needless, type Asks } from '../browser/asks.js'
import type { ConsentAnswer, ConsentCard } from '../browser/consents.js'
import type { SiteRules } from '../browser/sites.js'
import { consentAnswerDraft } from '../event-log/consent.js'
import type { ConsentTold } from '../notice/en-values.js'
import type { EventDraft } from '../event-log/model.js'
import { fail } from '../notice/notice.js'

export interface BrowserConsentsDeps {
  /** The cards of each machine's mirror, the hub's own machine too. */
  machines: () => Array<[machine: string, cards: ConsentCard[]]>
  answer: (machine: string, id: string, answer: ConsentAnswer) => Promise<void>
  /** The site opens for the project without a question from now on (`browser.allowed`). */
  allowSite: (project: string, site: string) => void
  /** The site joins the project's own (`browser.own`) or leaves them; `false` — it was so already. */
  ownSite: (project: string, site: string, on: boolean) => boolean
  /** What the project's sessions are asked about now. */
  rulesOf: (project: string) => { rules: SiteRules; asks: Asks }
  /** The kept secret may be typed on the origin from now on (BTN-2210); throws when there is no such secret any more. */
  bindSecret: (project: string, name: string, origin: string) => Promise<void>
  chatName: (chat: string) => string | null
  event: (draft: EventDraft) => void
}

/** What the sessions' browsers of every machine wait for a person's yes to (BTN-2209, `docs/browser/consent.md`), and the answers. */
export class BrowserConsents {
  /** The cards answered or being answered here, until their machine tells of them no more. */
  private readonly answered = new Set<string>()
  /** Sites on their way to the project's own: the other cards wait until it is known that the first one's machine heard its answer. */
  private owning = 0

  constructor(private readonly deps: BrowserConsentsDeps) {}

  /** Oldest first. */
  cards(): ConsentCard[] {
    return this.deps.machines().flatMap(([, cards]) => cards).sort((a, b) => a.since.localeCompare(b.since))
  }

  async answer(id: string, answer: ConsentAnswer): Promise<void> {
    const { machine, card } = this.find(id)
    if (card.kind === 'secret') {
      // Bound before the machine goes on: it asks the hub for the value again.
      if (answer === 'once') throw fail('request.required', { field: 'answer' })
      if (answer === 'project') await this.deps.bindSecret(card.project, card.secret ?? '', card.origin ?? '')
      return this.say(machine, card, answer, answer)
    }
    if (answer !== 'project') return this.say(machine, card, answer, answer)
    if (card.kind !== 'open') throw fail('request.required', { field: 'answer' })
    // The settings change under it: the card is this answer's, not `settle`'s.
    this.answered.add(id)
    this.deps.allowSite(card.project, card.site)
    await this.say(machine, card, answer, answer)
  }

  /**
   * "Don't ask… On <site>" (BTN-2448): the site is the project's own from now on, and the card has its yes. The site goes
   * first, or the next step of the session would ask again before the settings are there.
   */
  async own(id: string): Promise<void> {
    const { machine, card } = this.find(id)
    if (card.kind === 'secret') throw fail('request.required', { field: 'id' })
    this.owning++
    try {
      const added = this.deps.ownSite(card.project, card.site, true)
      try {
        await this.say(machine, card, 'once', 'own')
      } catch (error) {
        if (added) this.deps.ownSite(card.project, card.site, false)
        throw error
      }
    } finally {
      this.owning--
      this.settle()
    }
  }

  /** "Ask again" after it: what the sessions have done there stays done. */
  askAgain(project: string, site: string): void {
    this.deps.ownSite(project, site, false)
  }

  /** Says yes to the cards the settings would not ask about any more. A machine off the link has its answer when it is back. */
  settle(): void {
    if (this.owning > 0) return
    const waiting = this.deps.machines().flatMap(([machine, cards]) => cards.map((card) => ({ machine, card })))
    const ids = new Set(waiting.map(({ card }) => card.id))
    for (const id of this.answered) if (!ids.has(id)) this.answered.delete(id)
    for (const { machine, card } of waiting) {
      if (!this.answered.has(card.id) && needless(card, this.deps.rulesOf(card.project))) void this.say(machine, card, 'once', 'off').catch(() => {})
    }
  }

  private find(id: string): { machine: string; card: ConsentCard } {
    for (const [machine, cards] of this.deps.machines()) {
      const card = cards.find((each) => each.id === id)
      if (card !== undefined) return { machine, card }
    }
    throw fail('browser.consentGone', {})
  }

  private async say(machine: string, card: ConsentCard, answer: ConsentAnswer, told: ConsentTold): Promise<void> {
    this.answered.add(card.id)
    try {
      await this.deps.answer(machine, card.id, answer)
    } catch (error) {
      this.answered.delete(card.id)
      throw error
    }
    const draft = consentAnswerDraft(card, told, this.deps.chatName)
    if (draft !== null) this.deps.event(draft)
  }
}
