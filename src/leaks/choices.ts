import type { Db } from '../storage/database.js'
import type { LeakChoice, LeakChoiceKind, LoadKind } from '../stats/leaks.js'

interface ChoiceRow {
  project_id: string
  kind: LoadKind
  name: string
  choice: LeakChoiceKind
  at: string
}

const keyOf = (kind: LoadKind, name: string) => `${kind}\n${name}`

/**
 * The projects' postponed and kept items of the Leaks page's "Connected but barely used" (BTN-2032,
 * `docs/stats/leaks.md`): held in memory for the stats reader, which asks synchronously; written to `leak_choices`.
 */
export class LeakChoices {
  private readonly byProject = new Map<string, Map<string, LeakChoice>>()

  private constructor(private readonly db: Db) {}

  static async load(db: Db): Promise<LeakChoices> {
    const choices = new LeakChoices(db)
    const { rows } = await db.query<ChoiceRow>('select project_id, kind, name, choice, at from leak_choices')
    for (const row of rows) choices.mapOf(row.project_id).set(keyOf(row.kind, row.name), { kind: row.kind, name: row.name, choice: row.choice, at: row.at })
    return choices
  }

  /** MCP servers first, then by name. */
  of(project: string): LeakChoice[] {
    return [...(this.byProject.get(project)?.values() ?? [])].sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name))
  }

  async choose(project: string, kind: LoadKind, name: string, choice: LeakChoiceKind, at: string): Promise<void> {
    await this.db.query(
      `insert into leak_choices (project_id, kind, name, choice, at) values ($1, $2, $3, $4, $5)
       on conflict (project_id, kind, name) do update set choice = excluded.choice, at = excluded.at`,
      [project, kind, name, choice, at],
    )
    this.mapOf(project).set(keyOf(kind, name), { kind, name, choice, at })
  }

  /** `false` — there was no such choice. */
  async drop(project: string, kind: LoadKind, name: string): Promise<boolean> {
    if (this.byProject.get(project)?.has(keyOf(kind, name)) !== true) return false
    await this.db.query('delete from leak_choices where project_id = $1 and kind = $2 and name = $3', [project, kind, name])
    this.byProject.get(project)?.delete(keyOf(kind, name))
    return true
  }

  /** Drops the project's choices in memory; their rows go with `forgetProjectRows`. */
  forget(project: string): void {
    this.byProject.delete(project)
  }

  private mapOf(project: string): Map<string, LeakChoice> {
    let map = this.byProject.get(project)
    if (map === undefined) this.byProject.set(project, (map = new Map()))
    return map
  }
}
