import type { Db } from '../storage/database.js'
import type { SecretCaller } from './requests.js'

/** How long a given secret lives: until its chat is archived, its task is done, or for the project. */
export type SecretScope = 'chat' | 'task' | 'project'

/** What is known of a kept secret beside its name and lifetime; `package` and `key` come together. */
export interface SecretFacts {
  /** The package whose key it is (BTN-2076): the project's servers of the package take it from the key pool. */
  package?: string
  /** The pool's variable the package reads. */
  key?: string
  /** What the session called it and the site or service it is for (BTN-2190); none on a secret given before. */
  label?: string
  service?: string
}

/** A kept secret as the page sees it: never its value. */
export interface KeptSecretView extends SecretFacts {
  name: string
  scope: SecretScope
  /** The chat's or the task's id for a `chat` or `task` secret; `null` for the project's. */
  owner: string | null
  createdAt: string
  /** The origins a person let a session's browser type it on (BTN-2210, `docs/browser/secrets.md`); absent — none. */
  origins?: string[]
}

interface Row {
  project_id: string
  name: string
  scope: SecretScope
  owner: string | null
  created_at: string
  package: string | null
  key: string | null
  label: string | null
  service: string | null
  origins: string
  /** Read only for a package's key: the pool needs it at once, without the database. */
  value: string | null
}

const reaches = (secret: KeptSecretView, caller: SecretCaller): boolean =>
  secret.scope === 'project' || (secret.owner !== null && secret.owner === (secret.scope === 'task' ? caller.task : caller.chat))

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
      'select project_id, name, scope, owner, created_at, package, key, label, service, origins, case when key is null then null else value end as value from asked_secrets',
    )
    for (const row of rows) {
      const facts: SecretFacts = {
        ...(row.package === null || row.key === null ? {} : { package: row.package, key: row.key }),
        ...(row.label === null ? {} : { label: row.label }),
        ...(row.service === null ? {} : { service: row.service }),
      }
      kept.remember(row.project_id, row.name, row.scope, row.owner, row.created_at, facts, row.value ?? '', JSON.parse(row.origins) as string[])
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

  /**
   * A new value of the name replaces the old one with its scope, its package key and its description, if any; the
   * addresses it was allowed on go too: it may be another service's by now.
   */
  async put(project: string, name: string, value: string, scope: SecretScope, owner: string | null, at: string, facts: SecretFacts = {}, origins: string[] = []): Promise<void> {
    await this.db.query(
      `insert into asked_secrets (project_id, name, value, scope, owner, created_at, package, key, label, service, origins) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       on conflict (project_id, name) do update set value = excluded.value, scope = excluded.scope, owner = excluded.owner,
         created_at = excluded.created_at, package = excluded.package, key = excluded.key, label = excluded.label, service = excluded.service, origins = excluded.origins`,
      [project, name, value, scope, scope === 'project' ? null : owner, at, facts.package ?? null, facts.key ?? null, facts.label ?? null, facts.service ?? null, JSON.stringify(origins)],
    )
    this.remember(project, name, scope, owner, at, facts, value, origins)
  }

  /** Whether a person let the secret be typed on the origin. */
  allowedOn(project: string, name: string, origin: string): boolean {
    return this.byProject.get(project)?.get(name)?.origins?.includes(origin) === true
  }

  /** Lets the secret be typed on the origin from now on; `false` — there is no such secret, or it is a package's key. */
  async bind(project: string, name: string, origin: string): Promise<boolean> {
    const known = this.byProject.get(project)?.get(name)
    if (known === undefined || known.package !== undefined) return false
    if (!this.allowedOn(project, name, origin)) await this.setOrigins(project, known, [...(known.origins ?? []), origin])
    return true
  }

  /** `false` — it was not allowed there. */
  async unbind(project: string, name: string, origin: string): Promise<boolean> {
    if (!this.allowedOn(project, name, origin)) return false
    const known = this.byProject.get(project)!.get(name)!
    await this.setOrigins(project, known, known.origins!.filter((each) => each !== origin))
    return true
  }

  /** The memory first: two changes at once then write the list of both. */
  private async setOrigins(project: string, known: KeptSecretView, origins: string[]): Promise<void> {
    const before = known.origins
    known.origins = origins
    try {
      await this.db.query('update asked_secrets set origins = $3 where project_id = $1 and name = $2', [project, known.name, JSON.stringify(origins)])
    } catch (error) {
      known.origins = before
      throw error
    }
    if (known.origins.length === 0) delete known.origins
  }

  /** "Replace" of the project settings: a new value, the scope, the facts and the addresses kept; `false` — there is no such secret. */
  async replace(project: string, name: string, value: string, at: string): Promise<boolean> {
    const known = this.byProject.get(project)?.get(name)
    if (known === undefined) return false
    await this.put(project, name, value, known.scope, known.owner, at, known, known.origins)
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
   * The secrets the session of `caller` is told of (BTN-2190), by name: the project's, its own task's or chat's, never
   * another's; a package's key among them, though only its server takes the value.
   */
  available(caller: SecretCaller): KeptSecretView[] {
    return this.of(caller.project).filter((each) => reaches(each, caller))
  }

  /**
   * The value as the session of `caller` may use it (`ek-secret`, BTN-2077): the project's to any of its sessions, a
   * task's or a chat's only to that task's or chat's; a package's key to none, only its server takes it (BTN-2076).
   * `undefined` — none it may use.
   */
  async valueFor(caller: SecretCaller, name: string): Promise<string | undefined> {
    const known = this.byProject.get(caller.project)?.get(name)
    if (known === undefined || known.package !== undefined) return undefined
    return reaches(known, caller) ? this.value(caller.project, name) : undefined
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

  private remember(project: string, name: string, scope: SecretScope, owner: string | null, at: string, facts: SecretFacts, value: string, origins: string[]): void {
    this.mapOf(project).set(name, {
      name,
      scope,
      owner: scope === 'project' ? null : owner,
      createdAt: at,
      ...(facts.package === undefined ? {} : { package: facts.package, key: facts.key! }),
      ...(facts.label === undefined ? {} : { label: facts.label }),
      ...(facts.service === undefined ? {} : { service: facts.service }),
      ...(origins.length === 0 ? {} : { origins }),
    })
    let values = this.values.get(project)
    if (facts.package === undefined) values?.delete(name)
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
