import type { ConsentAnswer, ConsentCard } from '../browser/consents.js'
import { consentAnswerDraft } from '../event-log/consent.js'
import type { EventDraft } from '../event-log/model.js'
import { fail } from '../notice/notice.js'

export interface BrowserConsentsDeps {
  /** The cards of each machine's mirror, the hub's own machine too. */
  machines: () => Array<[machine: string, cards: ConsentCard[]]>
  answer: (machine: string, id: string, answer: ConsentAnswer) => Promise<void>
  /** The site opens for the project without a question from now on (`browser.allowed`). */
  allowSite: (project: string, site: string) => void
  /** The kept secret may be typed on the origin from now on (BTN-2210); throws when there is no such secret any more. */
  bindSecret: (project: string, name: string, origin: string) => Promise<void>
  chatName: (chat: string) => string | null
  event: (draft: EventDraft) => void
}

/** What the sessions' browsers of every machine wait for a person's yes to (BTN-2209, `docs/browser/consent.md`), and the answers. */
export class BrowserConsents {
  constructor(private readonly deps: BrowserConsentsDeps) {}

  /** Oldest first. */
  cards(): ConsentCard[] {
    return this.deps.machines().flatMap(([, cards]) => cards).sort((a, b) => a.since.localeCompare(b.since))
  }

  async answer(id: string, answer: ConsentAnswer): Promise<void> {
    for (const [machine, cards] of this.deps.machines()) {
      const card = cards.find((each) => each.id === id)
      if (card === undefined) continue
      if (card.kind === 'secret') {
        // Bound before the machine goes on: it asks the hub for the value again.
        if (answer === 'once') throw fail('request.required', { field: 'answer' })
        if (answer === 'project') await this.deps.bindSecret(card.project, card.secret ?? '', card.origin ?? '')
      } else if (answer === 'project') {
        if (card.kind !== 'open') throw fail('request.required', { field: 'answer' })
        this.deps.allowSite(card.project, card.site)
      }
      await this.deps.answer(machine, id, answer)
      const draft = consentAnswerDraft(card, answer, this.deps.chatName)
      if (draft !== null) this.deps.event(draft)
      return
    }
    throw fail('browser.consentGone', {})
  }
}
