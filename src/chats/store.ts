import type { Db, Queryable, Writes } from '../storage/database.js'
import { chatTitleOf, cut, type ChatChoice, type ChatMessage, type ChatRecord } from './model.js'

export interface ChatStoreDeps {
  db: Db
  writes: Writes
}

interface ChatRow {
  id: string
  project_id: string
  agent: string
  account: string
  model: string | null
  effort: string | null
  title: string | null
  first: string | null
  said: string
  last: string | null
  session_id: string | null
  machine_id: string | null
  created_at: string
  last_at: string
  read_at: string | null
  archived_at: string | null
  successor: string | null
  previous: string | null
  pending: string | null
  packages: string | null
  name: string | null
  handover: string | null
}

const COLUMNS = 'id, project_id, agent, account, model, effort, title, first, said, last, session_id, machine_id, created_at, last_at, read_at, archived_at, successor, previous, pending, packages, name, handover'

const iso = (ms: string | null): string | null => (ms === null ? null : new Date(Number(ms)).toISOString())
const ms = (at: string | null): number | null => (at === null ? null : Date.parse(at))

/** A chat's own choice of packages as kept (BTN-1696): `null` — none, and a value that does not parse is none too. */
function packagesOf(text: string | null): Record<string, boolean> {
  if (text === null) return {}
  try {
    const value: unknown = JSON.parse(text)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean'))
  } catch {
    return {}
  }
}

const packagesColumn = (packages: Record<string, boolean> | undefined): string | null =>
  packages === undefined || Object.keys(packages).length === 0 ? null : JSON.stringify(packages)

function recordOf(row: ChatRow): ChatRecord {
  return {
    id: row.id,
    project: row.project_id,
    agent: row.agent,
    account: row.account,
    model: row.model,
    effort: row.effort,
    title: row.title,
    name: row.name,
    first: row.first,
    said: row.said,
    last: row.last === null ? null : (JSON.parse(row.last) as ChatMessage),
    sessionId: row.session_id,
    machine: row.machine_id,
    createdAt: iso(row.created_at)!,
    lastAt: iso(row.last_at)!,
    readAt: iso(row.read_at),
    archivedAt: iso(row.archived_at),
    successor: row.successor,
    previous: row.previous,
    pending: row.pending,
    handover: row.handover,
    packages: packagesOf(row.packages),
  }
}

/** `%` and `_` of the user's words match themselves. */
const likeOf = (words: string): string => `%${words.replace(/[\\%_]/g, (char) => `\\${char}`)}%`

/**
 * The project chats (`chats`) and each project's last choice (`chat_choices`): the active chats read from memory, a
 * change written behind; the archive read from the database a page at a time.
 */
export class ChatStore {
  private readonly chats = new Map<string, ChatRecord>()
  private readonly choices = new Map<string, ChatChoice>()

  private constructor(
    private readonly deps: ChatStoreDeps,
    rows: ChatRecord[],
    choices: Array<[string, ChatChoice]>,
    /** By project, the last word of its archived chats: kept in memory, every build of the page's state reads it. */
    private readonly archivedLast: Map<string, string>,
  ) {
    for (const row of rows) this.chats.set(row.id, row)
    for (const [project, choice] of choices) this.choices.set(project, choice)
  }

  static async open(deps: ChatStoreDeps): Promise<ChatStore> {
    const { rows } = await deps.db.query<ChatRow>(`select ${COLUMNS} from chats where archived_at is null order by created_at, id`)
    const choices = await deps.db.query<{ project_id: string; account: string; model: string | null; effort: string | null; packages: string | null; machine_id: string | null }>(
      'select project_id, account, model, effort, packages, machine_id from chat_choices',
    )
    const archived = await deps.db.query<{ project_id: string; last_at: string }>('select project_id, max(last_at) as last_at from chats where archived_at is not null group by project_id')
    return new ChatStore(deps, rows.map(recordOf), choices.rows.map((row) => {
      const packages = packagesOf(row.packages)
      return [row.project_id, {
        account: row.account,
        model: row.model,
        effort: row.effort,
        ...(Object.keys(packages).length > 0 && { packages }),
        ...(row.machine_id !== null && { machine: row.machine_id }),
      }]
    }), new Map(archived.rows.map((row) => [row.project_id, iso(row.last_at)!])))
  }

  /** The active chats, of one project or of all. */
  active(project?: string): ChatRecord[] {
    return [...this.chats.values()].filter((chat) => project === undefined || chat.project === project)
  }

  /** The last word of the project's archived chats; `null` — it has none. */
  archivedAt(project: string): string | null {
    return this.archivedLast.get(project) ?? null
  }

  get(id: string): ChatRecord | undefined {
    return this.chats.get(id)
  }

  /** An active chat from memory, an archived one from the database. */
  async find(id: string): Promise<ChatRecord | undefined> {
    const active = this.chats.get(id)
    if (active !== undefined) return active
    await this.deps.writes.settled()
    const { rows } = await this.deps.db.query<ChatRow>(`select ${COLUMNS} from chats where id = $1`, [id])
    return rows[0] === undefined ? undefined : recordOf(rows[0])
  }

  /** Keeps the chat as it is now; an archived one leaves memory. */
  put(chat: ChatRecord): void {
    if (chat.archivedAt === null) this.chats.set(chat.id, chat)
    else {
      this.chats.delete(chat.id)
      const last = this.archivedLast.get(chat.project)
      if (last === undefined || chat.lastAt > last) this.archivedLast.set(chat.project, chat.lastAt)
    }
    this.deps.writes.add(`the chat ${chat.id}`, this.deps.db.query(
      `insert into chats (${COLUMNS}) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)
       on conflict (id) do update set title = excluded.title, name = excluded.name, first = excluded.first, said = excluded.said, last = excluded.last,
         session_id = excluded.session_id, machine_id = excluded.machine_id, last_at = excluded.last_at, read_at = excluded.read_at, archived_at = excluded.archived_at,
         successor = excluded.successor, previous = excluded.previous, pending = excluded.pending, handover = excluded.handover`,
      [
        chat.id, chat.project, chat.agent, chat.account, chat.model, chat.effort, chat.title, chat.first, chat.said,
        chat.last === null ? null : JSON.stringify(chat.last), chat.sessionId, chat.machine, ms(chat.createdAt), ms(chat.lastAt), ms(chat.readAt),
        ms(chat.archivedAt), chat.successor, chat.previous, chat.pending, packagesColumn(chat.packages), chat.name, chat.handover,
      ],
    ))
  }

  /** Forgets the chat for good: its row goes, not to the archive (BTN-1775, an empty chat). */
  remove(id: string): void {
    this.chats.delete(id)
    this.deps.writes.add(`the removal of the chat ${id}`, this.deps.db.query('delete from chats where id = $1', [id]))
  }

  choice(project: string): ChatChoice | null {
    return this.choices.get(project) ?? null
  }

  setChoice(project: string, choice: ChatChoice): void {
    this.choices.set(project, choice)
    this.deps.writes.add(`the chat choice of ${project}`, this.deps.db.query(
      `insert into chat_choices (project_id, account, model, effort, packages, machine_id) values ($1, $2, $3, $4, $5, $6)
       on conflict (project_id) do update set account = excluded.account, model = excluded.model, effort = excluded.effort, packages = excluded.packages,
         machine_id = excluded.machine_id`,
      [project, choice.account, choice.model, choice.effort, packagesColumn(choice.packages), choice.machine ?? null],
    ))
  }

  /**
   * Page `page` (from 0) of `size` chats of the project's archive, newest first; `words` — only the chats whose title or
   * messages have them. A page past the end is the last one.
   */
  async archived(project: string, words: string, page: number, size: number): Promise<{ chats: ChatRecord[]; total: number; page: number }> {
    await this.deps.writes.settled()
    const search = words.trim()
    const filter = search === '' ? '' : `and (coalesce(name, '') ilike $2 or coalesce(title, '') ilike $2 or coalesce(first, '') ilike $2 or said ilike $2 or coalesce(last, '') ilike $2)`
    const where = `from chats where project_id = $1 and archived_at is not null ${filter}`
    const params: unknown[] = [project, ...(search === '' ? [] : [likeOf(search)])]
    const total = (await this.deps.db.query<{ total: number }>(`select count(*)::int as total ${where}`, params)).rows[0]!.total
    const shown = Math.min(page, Math.max(0, Math.ceil(total / size) - 1))
    const { rows } = await this.deps.db.query<ChatRow>(
      `select ${COLUMNS} ${where} order by archived_at desc, id limit $${params.length + 1} offset $${params.length + 2}`,
      [...params, size, shown * size],
    )
    return { chats: rows.map(recordOf), total, page: shown }
  }

  /** The chats that go on from each of `ids` (their `previous`, BTN-2072), oldest first; an active one as memory has it. */
  async continuations(ids: string[]): Promise<Map<string, ChatRecord[]>> {
    const found = new Map<string, ChatRecord[]>()
    if (ids.length === 0) return found
    await this.deps.writes.settled()
    const { rows } = await this.deps.db.query<ChatRow>(
      `select ${COLUMNS} from chats where previous in (${ids.map((_, index) => `$${index + 1}`).join(', ')}) order by created_at, id`,
      ids,
    )
    for (const row of rows) {
      const chat = this.chats.get(row.id) ?? recordOf(row)
      found.set(row.previous!, [...(found.get(row.previous!) ?? []), chat])
    }
    return found
  }
}

/** The project and title of each of `ids` that has a record, archived ones too: what `/stats` shows a chat by (BTN-2791). */
export async function chatFaces(db: Queryable, ids: string[]): Promise<Record<string, { projectId: string; title: string | null }>> {
  if (ids.length === 0) return {}
  const { rows } = await db.query<ChatRow>(`select ${COLUMNS} from chats where id in (${ids.map((_, index) => `$${index + 1}`).join(', ')})`, ids)
  return Object.fromEntries(rows.map((row) => {
    const chat = recordOf(row)
    const title = chatTitleOf(chat)
    return [chat.id, { projectId: chat.project, title: title === null ? null : cut(title) }]
  }))
}

/** `[chat, sessionId]` of the machine's active chats with a session: handed back at its connection (`ChatSessions`, BTN-1772). */
export async function loadChatSessions(db: Queryable, machine: string): Promise<[string, string][]> {
  const { rows } = await db.query<{ id: string; session_id: string }>(
    'select id, session_id from chats where machine_id = $1 and archived_at is null and session_id is not null order by created_at, id',
    [machine],
  )
  return rows.map((row) => [row.id, row.session_id])
}

/** The session and the last word, ms, of every chat that holds one, archived chats too (BTN-2487). */
export async function chatActivity(db: Queryable): Promise<{ sessionId: string; lastAt: number }[]> {
  const { rows } = await db.query<Pick<ChatRow, 'session_id' | 'last_at'>>('select session_id, last_at from chats where session_id is not null')
  return rows.map((row) => ({ sessionId: row.session_id!, lastAt: Date.parse(iso(row.last_at)!) }))
}

/**
 * The machine of the chat whose session `sessionId` is, archived chats too (BTN-1794); `undefined` — no chat's. Read
 * from the database: an archived chat is there long before its transcript is opened.
 */
export async function chatMachineOf(db: Queryable, sessionId: string): Promise<string | undefined> {
  const { rows } = await db.query<{ machine_id: string }>(
    'select machine_id from chats where session_id = $1 and machine_id is not null order by created_at desc, id limit 1',
    [sessionId],
  )
  return rows[0]?.machine_id
}

/** The project and machine of the chat whose session `sessionId` is, archived chats too (the logbook, BTN-1781). */
export async function chatOfSession(db: Queryable, sessionId: string): Promise<{ project: string; machine?: string } | undefined> {
  const { rows } = await db.query<{ project_id: string; machine_id: string | null }>(
    'select project_id, machine_id from chats where session_id = $1 order by created_at desc, id limit 1',
    [sessionId],
  )
  const row = rows[0]
  return row === undefined ? undefined : { project: row.project_id, ...(row.machine_id === null ? {} : { machine: row.machine_id }) }
}

/** A session of a chat's line of renewals. */
export interface ChatSessionRow {
  chat: string
  sessionId: string
  machine?: string
  account: string
  start: string
  end: string
}

/**
 * The sessions of the project's chat and of every chat it renewed or was renewed into, oldest first (BTN-1781); a chat
 * of the line that never started a session is left out. Empty — no such chat of the project.
 */
export async function chatSessionsOf(db: Queryable, project: string, chat: string): Promise<ChatSessionRow[]> {
  const { rows } = await db.query<ChatRow>(
    `with recursive
       back(id, previous) as (select id, previous from chats where id = $1 and project_id = $2
         union select c.id, c.previous from chats c join back b on c.id = b.previous where c.project_id = $2),
       ahead(id, successor) as (select id, successor from chats where id = $1 and project_id = $2
         union select c.id, c.successor from chats c join ahead a on c.id = a.successor where c.project_id = $2)
     select ${COLUMNS} from chats where id in (select id from back union select id from ahead) and session_id is not null
     order by created_at, id`,
    [chat, project],
  )
  return rows.map((row) => ({
    chat: row.id,
    sessionId: row.session_id!,
    ...(row.machine_id === null ? {} : { machine: row.machine_id }),
    account: row.account,
    start: iso(row.created_at)!,
    end: iso(row.last_at)!,
  }))
}
