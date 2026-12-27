import { randomUUID } from 'node:crypto'
import { fail } from '../notice/notice.js'
import { tabLine } from './tab-log.js'

/** `once` — this step, or this site in this tab until it closes; `project` — the site opens, or the secret is typed there, for the project from now on. */
export type ConsentAnswer = 'once' | 'project' | 'deny'
export const CONSENT_ANSWERS: readonly ConsentAnswer[] = ['once', 'project', 'deny']

/** What waits for a person's yes in a session's tab: the page's card (`docs/browser/consent.md`). */
export interface ConsentCard {
  id: string
  project: string
  task: string | null
  chat: string | null
  tab: string
  site: string
  /**
   * `open` — a site not the project's; `press` — a button that says what it does; `send` — a request the press made;
   * `secret` — a kept secret to type (BTN-2210), allowed for good or not at all; `file` — files of the session's folder
   * given to the site (BTN-2211), asked every time.
   */
  kind: 'open' | 'press' | 'send' | 'secret' | 'file'
  /** The names of the files, without their folders. */
  files?: string[]
  /** The name of the secret, and the whole origin it is to be typed on: the yes binds one to the other. */
  secret?: string
  origin?: string
  /** What is written on the button, where it is known. */
  label?: string
  /** The method of a request that sends: `POST`. */
  method?: string
  /** The address it opens or sends to, without its query. */
  address: string
  since: string
}

export type ConsentAsk = Omit<ConsentCard, 'id' | 'since'>

export interface ConsentsDeps {
  /** `cards()` changed. */
  changed: () => void
  log: (line: string) => void
}

/** The open requests of this machine's browsers (BTN-2209); in memory only, a card lives as long as its tab. */
export class Consents {
  private readonly open = new Map<string, { card: ConsentCard; done: (answer: ConsentAnswer | 'gone') => void }>()

  constructor(private readonly deps: ConsentsDeps) {}

  ask(ask: ConsentAsk): { id: string; answer: Promise<ConsentAnswer | 'gone'> } {
    const id = randomUUID()
    const answer = new Promise<ConsentAnswer | 'gone'>((done) => this.open.set(id, { card: { id, ...ask, since: new Date().toISOString() }, done }))
    this.log(ask, `asks: ${ask.kind} on ${ask.site}`)
    this.deps.changed()
    return { id, answer }
  }

  /** Oldest first. */
  cards(): ConsentCard[] {
    return [...this.open.values()].map(({ card }) => card)
  }

  answer(id: string, answer: ConsentAnswer): void {
    const asked = this.open.get(id)
    if (asked === undefined) throw fail('browser.consentGone', {})
    this.end(id, answer)
    this.log(asked.card, `${asked.card.kind} on ${asked.card.site} answered: ${answer}`)
  }

  private log({ project, task, chat, tab }: ConsentAsk, event: string): void {
    this.deps.log(tabLine({ project, task: task ?? chat ?? '' }, tab, event))
  }

  /** Nobody waits for it any more: its tab is closed. */
  drop(id: string): void {
    if (this.open.has(id)) this.end(id, 'gone')
  }

  private end(id: string, answer: ConsentAnswer | 'gone'): void {
    const { done } = this.open.get(id)!
    this.open.delete(id)
    done(answer)
    this.deps.changed()
  }
}
