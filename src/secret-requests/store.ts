import type { Db } from '../storage/database.js'
import type { PackageKey } from './package-key.js'

/** How long a given secret lives: until its chat is archived, its task is done, or for the project. */
export type SecretScope = 'chat' | 'task' | 'project'

/** A kept secret as the page sees it: never its value. */
export interface KeptSecretView {
  name: string
  scope: SecretScope
  /** The chat's or the task's id for a `chat` or `task` secret; `null` for the project's. */
  owner: string | null
  createdAt: string
  /** The package whose key it is (BTN-2076): the project's servers of the package take it from the key pool. */
  package?: string
  /** The pool's variable the package reads. */
  key?: string
}

interface Row {
  project_id: string
  name: string
  scope: SecretScope
  owner: string | null
  created_at: string
  package: string | null
  key: string | null
  /** Read only for a package's key: the pool needs it at once, without the database. */
  value: string | null
}

/**
 * The secrets sessions asked for and the person gave on the page (BTN-2075, `docs/sessions/secrets.md`), one value a
 * name in a project, in `asked_secrets`. The names and dates are held in memory for the state; a value is read from the
 * database only by its user and never leaves the hub. A package's key (BTN-2076) is the exception: its value is held in
 * memory too, a layer of the project's key pool (`poolKeys`), which the gateway reads at each request.
 */
export class KeptSecrets {
  private readonly byProject = new Map<string, Map<string, KeptSecretView>>()
  /** By project, then name: the values of the package keys. */
  private readonly values = new Map<string, Map<string, string>>()

  private constructor(private readonly db: Db) {}

  static async load(db: Db): Promise<KeptSecrets> {
    const kept = new KeptSecrets(db)
    const { rows } = await db.query<Row>(
      'select project_id, name, scope, owner, created_at, package, key, case when key is null then null else value end as value from asked_secrets',
    )
    for (const row of rows) {
      const bound = row.package === null || row.key === null ? undefined : { package: row.package, key: row.key }
      kept.remember(row.project_id, row.name, row.scope, row.owner, row.created_at, bound, row.value ?? '')
    }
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

  /**
   * The project's package keys (BTN-2076): by the pool's variable, the latest given of a variable winning. The key pool
   * takes them over the project's profiles.
   */
  poolKeys(project: string): Record<string, string> {
    const values = this.values.get(project)
    if (values === undefined) return {}
    const bound = [...values.keys()].map((name) => this.byProject.get(project)!.get(name)!).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    return Object.fromEntries(bound.map((each) => [each.key!, values.get(each.name)!]))
  }

  /** A new value of the name replaces the old one with its scope and its package key, if any. */
  async put(project: string, name: string, value: string, scope: SecretScope, owner: string | null, at: string, bound?: PackageKey): Promise<void> {
    await this.db.query(
      `insert into asked_secrets (project_id, name, value, scope, owner, created_at, package, key) values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (project_id, name) do update set value = excluded.value, scope = excluded.scope, owner = excluded.owner,
         created_at = excluded.created_at, package = excluded.package, key = excluded.key`,
      [project, name, value, scope, scope === 'project' ? null : owner, at, bound?.package ?? null, bound?.key ?? null],
    )
    this.remember(project, name, scope, owner, at, bound, value)
  }

  /** "Replace" of the project settings: a new value, the scope and the package key kept; `false` — there is no such secret. */
  async replace(project: string, name: string, value: string, at: string): Promise<boolean> {
    const known = this.byProject.get(project)?.get(name)
    if (known === undefined) return false
    await this.put(project, name, value, known.scope, known.owner, at, known.package === undefined ? undefined : { package: known.package, key: known.key! })
    return true
  }

  /** Whether the secret is a package's key: its change reaches the project's servers. */
  bound(project: string, name: string): boolean {
    return this.values.get(project)?.has(name) === true
  }

  async value(project: string, name: string): Promise<string | undefined> {
    const { rows } = await this.db.query<{ value: string }>('select value from asked_secrets where project_id = $1 and name = $2', [project, name])
    return rows[0]?.value
  }

  /**
   * The value as the session of `caller` may use it (`ek-secret`, BTN-2077): the project's to any of its sessions, a
   * task's or a chat's only to that task's or chat's; a package's key to none, only its server takes it (BTN-2076).
   * `undefined` — none it may use.
   */
  async valueFor(caller: { project: string; task: string | null; chat: string | null }, name: string): Promise<string | undefined> {
    const known = this.byProject.get(caller.project)?.get(name)
    if (known === undefined || known.package !== undefined) return undefined
    const mine = known.scope === 'project' || (known.scope === 'task' ? known.owner === caller.task : known.owner === caller.chat)
    return mine ? this.value(caller.project, name) : undefined
  }

  /** `false` — there was no such secret. */
  async remove(project: string, name: string): Promise<boolean> {
    if (!this.has(project, name)) return false
    await this.db.query('delete from asked_secrets where project_id = $1 and name = $2', [project, name])
    this.drop(project, name)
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
    for (const each of gone) this.drop(each.project, each.name)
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
    this.values.delete(project)
  }

  private remember(project: string, name: string, scope: SecretScope, owner: string | null, at: string, bound: PackageKey | undefined, value: string): void {
    const view: KeptSecretView = { name, scope, owner: scope === 'project' ? null : owner, createdAt: at }
    if (bound !== undefined) Object.assign(view, { package: bound.package, key: bound.key })
    this.mapOf(project).set(name, view)
    let values = this.values.get(project)
    if (bound === undefined) values?.delete(name)
    else {
      if (values === undefined) this.values.set(project, (values = new Map()))
      values.set(name, value)
    }
  }

  private drop(project: string, name: string): void {
    this.byProject.get(project)?.delete(name)
    this.values.get(project)?.delete(name)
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
