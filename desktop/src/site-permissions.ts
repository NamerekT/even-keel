import { siteOf } from './rules.js'
import { readJson, writeJson } from './settings.js'

const THINGS = ['camera', 'microphone', 'location'] as const
export type SiteThing = (typeof THINGS)[number]

export interface SiteQuestion {
  /** As `siteKey` names it. */
  site: string
  things: SiteThing[]
}

export interface SiteAnswer {
  /** As `siteKey` names it. */
  site: string
  thing: SiteThing
  allowed: boolean
}

/** What a permission of Chromium means to a person; empty — nobody is asked about it. */
export function thingsAsked(permission: string, media: readonly string[] = []): SiteThing[] {
  if (permission === 'geolocation' || permission === 'geolocation-approximate') return ['location']
  if (permission !== 'media') return []
  return [...(media.includes('video') ? (['camera'] as const) : []), ...(media.includes('audio') ? (['microphone'] as const) : [])]
}

/** Whose answer it is: the site's origin, or for a site inside another both, so that one allowed on its own page is not allowed inside any other. `null` — a frame with no site of its own. */
export function siteKey(asks: string, top: string): string | null {
  const [site, over] = [siteOf(asks), siteOf(top)]
  if (site === null || over === null) return null
  return site === over ? site : `${site} ${over}`
}

type Answers = Partial<Record<SiteThing, boolean>>

/** What the person let the sites of each project use (docs/desktop/tabs.md, "What a site may do"), a file of the app's `userData`. */
export class SitePermissions {
  private readonly projects = new Map<string, Map<string, Answers>>()
  private last: Promise<unknown> = Promise.resolve()

  constructor(private readonly path: string) {
    for (const [project, sites] of entries(readJson(path))) {
      for (const [site, answers] of entries(sites)) {
        for (const thing of THINGS) {
          const allowed = (answers as Record<string, unknown> | null)?.[thing]
          if (typeof allowed === 'boolean') this.put(project, site, thing, allowed)
        }
      }
    }
  }

  /** Whether the person has allowed all of it already. */
  has(project: string, site: string | null, things: readonly SiteThing[]): boolean {
    if (site === null || things.length === 0) return false
    const answers = this.answersOf(project, site)
    return things.every((thing) => answers[thing] === true)
  }

  /**
   * Asks about what has no answer yet, one question at a time over all sites. `inSight` — resolves when the person looks
   * at the tab, `false` when its site has gone; `ask` — `null` when nobody has answered: that is a refusal, not kept.
   */
  async request(project: string, site: string, things: readonly SiteThing[], inSight: () => Promise<boolean>, ask: (question: SiteQuestion) => Promise<boolean | null>): Promise<boolean> {
    if (this.open(project, site, things).length > 0) {
      if (!(await inSight())) return false
      const turn = this.last.then(async () => {
        // The question before may have been the same one.
        const open = this.open(project, site, things)
        if (open.length === 0) return
        const allowed = await ask({ site, things: open })
        if (allowed === null) return
        for (const thing of open) this.put(project, site, thing, allowed)
        this.save()
      })
      this.last = turn.catch(() => {})
      await this.last
    }
    return this.has(project, site, things)
  }

  /** The answers a tab at `url` lives by: the site's own and those of the sites inside it. */
  answered(project: string, url: string): SiteAnswer[] {
    const top = siteOf(url)
    if (top === null) return []
    return [...(this.projects.get(project) ?? [])]
      .filter(([site]) => site.split(' ').at(-1) === top)
      .flatMap(([site, answers]) => THINGS.flatMap((thing) => (answers[thing] === undefined ? [] : [{ site, thing, allowed: answers[thing] }])))
  }

  /** `null` — asked again at the site's next request. */
  change(project: string, site: string, thing: SiteThing, allowed: boolean | null): void {
    if (allowed === null) delete this.projects.get(project)?.get(site)?.[thing]
    else this.put(project, site, thing, allowed)
    this.save()
  }

  forget(project: string): void {
    if (this.projects.delete(project)) this.save()
  }

  /** What has to be asked; nothing once a part is refused. */
  private open(project: string, site: string, things: readonly SiteThing[]): SiteThing[] {
    const answers = this.answersOf(project, site)
    return things.some((thing) => answers[thing] === false) ? [] : things.filter((thing) => answers[thing] === undefined)
  }

  private answersOf(project: string, site: string): Answers {
    return this.projects.get(project)?.get(site) ?? {}
  }

  private put(project: string, site: string, thing: SiteThing, allowed: boolean): void {
    const sites = this.projects.get(project) ?? new Map<string, Answers>()
    this.projects.set(project, sites.set(site, { ...sites.get(site), [thing]: allowed }))
  }

  private save(): void {
    writeJson(this.path, Object.fromEntries([...this.projects].map(([project, sites]) => [project, Object.fromEntries(sites)])))
  }
}

const entries = (value: unknown): [string, unknown][] => (typeof value === 'object' && value !== null ? Object.entries(value) : [])
