import type { Db } from '../storage/database.js'

/** How long a given secret lives: until its chat is archived, its task is done, or for the project. */
export type SecretScope = 'chat' | 'task' | 'project'

/** A kept secret as the page sees it: never its value. */
export interface KeptSecretView {
  name: string
  scope: SecretScope
  /** The chat's or the task's id for a `chat` or `task` secret; `null` for the project's. */
  owner: string | null
  createdAt: string
}

interface Row {
  project_id: string
  name: string
  scope: SecretScope
  owner: string | null
  created_at: string
}

/**
 * The secrets sessions asked for and the person gave on the page (BTN-2075, `docs/sessions/secrets.md`), one value a
 * name in a project, in `asked_secrets`. The names and dates are held in memory for the state; a value is read from the
 * database only by its user and never leaves the hub.
 */
export class KeptSecrets {
  private readonly byProject = new Map<string, Map<string, KeptSecretView>>()

  private constructor(private readonly db: Db) {}

  static async load(db: Db): Promise<KeptSecrets> {
    const kept = new KeptSecrets(db)
    const { rows } = await db.query<Row>('select project_id, name, scope, owner, created_at from asked_secrets')
    for (const row of rows) kept.mapOf(row.project_id).set(row.name, { name: row.name, scope: row.scope, owner: row.owner, createdAt: row.created_at })
    return kept
  }

  /** By name. */
  of(project: string): KeptSecretView[] {
    return [...(this.byProject.get(project)?.values() ?? [])].sort((a, b) => a.name.localeCompare(b.name))
  }

  /** Every project's that has any. */
  all(): Record<string, KeptSecretView[]> {
    return Object.fromEntries([...this.byProject.keys()].map((project): [string, KeptSecretView[]] => [project, this.of(project)]).filter(([, list]) => list.length > 0))
  }

  has(project: string, name: string): boolean {
    return this.byProject.get(project)?.has(name) === true
  }

  /** A new value of the name replaces the old one with its scope. */
  async put(project: string, name: string, value: string, scope: SecretScope, owner: string | null, at: string): Promise<void> {
    await this.db.query(
      `insert into asked_secrets (project_id, name, value, scope, owner, created_at) values ($1, $2, $3, $4, $5, $6)
       on conflict (project_id, name) do update set value = excluded.value, scope = excluded.scope, owner = excluded.owner, created_at = excluded.created_at`,
      [project, name, value, scope, scope === 'project' ? null : owner, at],
    )
    this.mapOf(project).set(name, { name, scope, owner: scope === 'project' ? null : owner, createdAt: at })
  }

  /** "Replace" of the project settings: a new value, the scope kept; `false` — there is no such secret. */
  async replace(project: string, name: string, value: string, at: string): Promise<boolean> {
    const known = this.byProject.get(project)?.get(name)
    if (known === undefined) return false
    await this.put(project, name, value, known.scope, known.owner, at)
    return true
  }

  async value(project: string, name: string): Promise<string | undefined> {
    const { rows } = await this.db.query<{ value: string }>('select value from asked_secrets where project_id = $1 and name = $2', [project, name])
    return rows[0]?.value
  }

  /**
   * The value as the session of `caller` may use it (`ek-secret`, BTN-2077): the project's to any of its sessions, a
   * task's or a chat's only to that task's or chat's. `undefined` — none it may use.
   */
  async valueFor(caller: { project: string; task: string | null; chat: string | null }, name: string): Promise<string | undefined> {
    const known = this.byProject.get(caller.project)?.get(name)
    if (known === undefined) return undefined
    const mine = known.scope === 'project' || (known.scope === 'task' ? known.owner === caller.task : known.owner === caller.chat)
    return mine ? this.value(caller.project, name) : undefined
  }

  /** `false` — there was no such secret. */
  async remove(project: string, name: string): Promise<boolean> {
    if (!this.has(project, name)) return false
    await this.db.query('delete from asked_secrets where project_id = $1 and name = $2', [project, name])
    this.byProject.get(project)?.delete(name)
    return true
  }

  /**
   * Deletes the secrets that live as long as the chat or the task `owner` — a task's only in its `project`, a task key
   * being unique only there — and gives their names.
   */
  async endOf(scope: 'chat' | 'task', owner: string, project?: string): Promise<{ project: string; name: string }[]> {
    const gone = this.ownedBy(scope, owner, project)
    if (gone.length === 0) return []
    await this.db.query('delete from asked_secrets where scope = $1 and owner = $2 and ($3::text is null or project_id = $3)', [scope, owner, project ?? null])
    for (const each of gone) this.byProject.get(each.project)?.delete(each.name)
    return gone
  }

  /** A chat that goes on in a new one (`successor`) hands its secrets on; gives their names. */
  async carry(chat: string, successor: string): Promise<{ project: string; name: string }[]> {
    const moved = this.ownedBy('chat', chat)
    if (moved.length === 0) return []
    await this.db.query("update asked_secrets set owner = $2 where scope = 'chat' and owner = $1", [chat, successor])
    for (const each of moved) this.byProject.get(each.project)!.get(each.name)!.owner = successor
    return moved
  }

  /** Drops the project's secrets in memory; their rows go with `forgetProjectRows`. */
  forget(project: string): void {
    this.byProject.delete(project)
  }

  private ownedBy(scope: 'chat' | 'task', owner: string, only?: string): { project: string; name: string }[] {
    return [...this.byProject]
      .filter(([project]) => only === undefined || project === only)
      .flatMap(([project, map]) => [...map.values()].filter((each) => each.scope === scope && each.owner === owner).map((each) => ({ project, name: each.name })))
  }

  private mapOf(project: string): Map<string, KeptSecretView> {
    let map = this.byProject.get(project)
    if (map === undefined) this.byProject.set(project, (map = new Map()))
    return map
  }
}
