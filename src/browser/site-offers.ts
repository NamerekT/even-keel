import type { Db } from '../storage/database.js'

/** What is known of a project's hint that a local site can be watched beside the chat (BTN-2225). */
export interface SiteOffer {
  /** The chat whose hint a person saw first, `<project>/<task>` or `chat:<id>`: no other chat of the project shows one. */
  place: string | null
  /** Closed for good, on every device. */
  closed: boolean
}

/** The page's part of the hint (`EvenKeelState.siteHint`). */
export interface SiteHintView {
  /** The ports Even Keel itself listens on: an address with one is no site of the session. */
  ports: number[]
  /** By project; one whose hint nobody has seen is left out. */
  offers: Record<string, SiteOffer>
}

/** The projects' hints that were seen or closed: held in memory for the state, written to `site_offers`. */
export class SiteOffers {
  private constructor(
    private readonly db: Db,
    private readonly byProject: Map<string, SiteOffer>,
  ) {}

  static async load(db: Db): Promise<SiteOffers> {
    const { rows } = await db.query<{ project_id: string; place: string | null; closed: boolean }>('select project_id, place, closed from site_offers')
    return new SiteOffers(db, new Map(rows.map(({ project_id, place, closed }) => [project_id, { place, closed }])))
  }

  all(): Record<string, SiteOffer> {
    return Object.fromEntries(this.byProject)
  }

  /** A person saw the hint in this chat; `false` — another chat was first, or it is closed. */
  async see(project: string, place: string): Promise<boolean> {
    if (this.byProject.has(project)) return false
    const offer = { place, closed: false }
    this.byProject.set(project, offer)
    await this.write(project, offer, null)
    return true
  }

  /** `false` — it was closed already. */
  async close(project: string): Promise<boolean> {
    const before = this.byProject.get(project) ?? null
    if (before?.closed === true) return false
    const offer = { place: before?.place ?? null, closed: true }
    this.byProject.set(project, offer)
    await this.write(project, offer, before)
    return true
  }

  /** Drops the project's hint in memory; its row goes with `forgetProjectRows`. */
  forget(project: string): void {
    this.byProject.delete(project)
  }

  /** The memory goes first, so that of two chats at once only one is first; a failed write takes it back. */
  private async write(project: string, offer: SiteOffer, before: SiteOffer | null): Promise<void> {
    try {
      await this.db.query(
        `insert into site_offers (project_id, place, closed) values ($1, $2, $3)
         on conflict (project_id) do update set place = excluded.place, closed = excluded.closed`,
        [project, offer.place, offer.closed],
      )
    } catch (error) {
      if (this.byProject.get(project) === offer) {
        if (before === null) this.byProject.delete(project)
        else this.byProject.set(project, before)
      }
      throw error
    }
  }
}
