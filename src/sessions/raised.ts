import { isChatName } from '../chats/model.js'
import type { SessionView } from '../state.js'
import type { Queryable, Writes } from '../storage/database.js'

/** A moment not raised for this long is forgotten at the start: no list shows its session. */
const KEPT_MS = 30 * 24 * 60 * 60 * 1000

type RaisedView = Pick<SessionView, 'task' | 'sessionId' | 'copyOf' | 'lamp' | 'asking' | 'ask' | 'waitingFor' | 'startupDialog' | 'startedAt' | 'lastActivityAt' | 'feed'>

const later = (a: string | null, b: string | null): string | null => (a === null || (b !== null && Date.parse(b) > Date.parse(a)) ? b : a)

/** Its turn goes on, the wait for its own background command included, and it waits for no answer. */
const works = (view: RaisedView): boolean =>
  view.lamp === 'working' && !view.asking && view.ask === null && view.waitingFor === null && view.startupDialog === null

/**
 * The moment the session's place in a list goes by (BTN-2271): the last time its turn was over, however it ended, the
 * session asked, or the user wrote. Nothing a working session writes moves it, nor does a turn that began by itself.
 * A chat's mid-turn message is passed over: `ProjectChats.send` raised the chat as the user wrote, and its line comes
 * only when the session takes it. `kept` — the moment known before; `null` — none is known.
 */
export function raisedOf(view: RaisedView, kept: string | null): string | null {
  const chat = isChatName(view.task)
  const said = view.feed.findLast((line) => (line.kind === 'prompt' || line.kind === 'answer') && !(chat && line.midTurn === true))
  return later(later(kept, said?.at ?? null), works(view) ? null : view.lastActivityAt)
}

/**
 * These moments on the hub, kept through a restart (table `raised_moments`): of a project chat by the chat's id,
 * whatever session it is on, of any other session by the session's. In memory, a change written behind.
 */
export class RaisedMoments {
  private constructor(
    private readonly deps: { db: Queryable; writes: Writes },
    private readonly moments: Map<string, string>,
  ) {}

  static async open({ db, writes, now }: { db: Queryable; writes: Writes; now: () => Date }): Promise<RaisedMoments> {
    await db.query('delete from raised_moments where raised_at < $1', [now().getTime() - KEPT_MS])
    const { rows } = await db.query<{ id: string; raised_at: number | string }>('select id, raised_at from raised_moments')
    return new RaisedMoments({ db, writes }, new Map(rows.map((row) => [row.id, new Date(Number(row.raised_at)).toISOString()])))
  }

  /** The session's moment; its start while no other is known. */
  of(view: RaisedView): string {
    return raisedOf(view, this.keptOf(view)) ?? view.startedAt
  }

  /** The chat's moment with the session it is on now; its creation while no other is known. */
  chat(id: string, view: RaisedView | undefined, createdAt: string): string {
    const kept = this.moments.get(id) ?? createdAt
    return view === undefined ? kept : (raisedOf(view, kept) ?? kept)
  }

  /** The user wrote in the chat. */
  raise(id: string, at: string): void {
    this.keep([[id, at]])
  }

  /** Keeps the moments of the sessions as they are now. A finished task session is in no list by its moment. */
  observe(views: readonly RaisedView[]): void {
    this.keep(views.filter((view) => isChatName(view.task) || view.lamp !== 'finished').map((view) => [keyOf(view), this.of(view)]))
  }

  private keptOf(view: RaisedView): string | null {
    return this.moments.get(keyOf(view)) ?? (view.copyOf === undefined ? undefined : this.moments.get(view.copyOf)) ?? null
  }

  private keep(entries: readonly (readonly [string, string])[]): void {
    const fresh = new Map<string, string>()
    for (const [id, at] of entries) {
      const kept = this.moments.get(id) ?? null
      if (later(kept, at) === kept) continue
      this.moments.set(id, at)
      fresh.set(id, at)
    }
    if (fresh.size === 0) return
    this.deps.writes.add(`the places of ${fresh.size} sessions`, this.deps.db.query(
      `insert into raised_moments (id, raised_at) select id, raised_at from json_to_recordset($1::json) as fresh(id text, raised_at bigint)
       on conflict (id) do update set raised_at = excluded.raised_at`,
      [JSON.stringify([...fresh].map(([id, at]) => ({ id, raised_at: Date.parse(at) })))],
    ))
  }
}

const keyOf = (view: RaisedView): string => (isChatName(view.task) ? view.task : view.sessionId)
