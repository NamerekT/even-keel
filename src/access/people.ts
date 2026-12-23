import { randomUUID } from 'node:crypto'
import { fail } from '../notice/notice.js'
import type { Db } from '../storage/database.js'
import { NOBODY, type Rights, type Role } from './rights.js'
import { ensureOwner, peopleOf, rolesOf, type Person } from './store.js'

/**
 * The people of the hub and what each may do (BTN-2299, `docs/web/rights.md`), held in memory so that a check of rights
 * reads no database; every change is written first.
 */
export class People {
  /** The earliest first. */
  private readonly held = new Map<string, Person>()
  private readonly roles = new Map<string, Map<string, Role>>()
  private listener: (person: string) => void = () => {}

  private constructor(private readonly db: Db) {}

  static async load(db: Db): Promise<People> {
    await ensureOwner(db)
    const people = new People(db)
    for (const person of await peopleOf(db)) people.held.set(person.id, person)
    for (const { person, project, role } of await rolesOf(db)) people.rolesHeld(person).set(project, role)
    return people
  }

  /** Called with the person whose rights changed or who was removed, once it is written. */
  onChange(listener: (person: string) => void): void {
    this.listener = listener
  }

  /** The first of the hub's owners: the owner key and this machine act as them. */
  get owner(): string {
    for (const person of this.held.values()) if (person.owner) return person.id
    throw new Error('the hub has no owner')
  }

  list(): Person[] {
    return [...this.held.values()]
  }

  find(id: string): Person | undefined {
    return this.held.get(id)
  }

  rightsOf(id: string): Rights {
    const person = this.held.get(id)
    return person === undefined ? NOBODY : { person: id, owner: person.owner, roles: this.roles.get(id) ?? new Map() }
  }

  async add(name: string, now = new Date()): Promise<Person> {
    const person: Person = { id: randomUUID(), name, createdAt: now.toISOString(), owner: false }
    await this.db.query('insert into people (id, name, created_at, owner) values ($1, $2, $3, false)', [person.id, name, person.createdAt])
    this.held.set(person.id, person)
    return person
  }

  /** Makes the person an owner or takes it back; the hub's last owner stays one. */
  async setOwner(id: string, owner: boolean): Promise<void> {
    const person = this.held.get(id)
    if (person === undefined || person.owner === owner) return
    const { affectedRows } = await this.db.query(`update people set owner = $2 where id = $1 and ($2 or ${OTHER_OWNER})`, [id, owner])
    if ((affectedRows ?? 0) === 0) throw fail('auth.lastOwner', {})
    this.held.set(id, { ...person, owner })
    this.listener(id)
  }

  /** The person's role in the project; `null` — none. */
  async setRole(id: string, project: string, role: Role | null): Promise<void> {
    if (!this.held.has(id)) return
    if (role === null) await this.db.query('delete from project_roles where person_id = $1 and project_id = $2', [id, project])
    else {
      await this.db.query(
        'insert into project_roles (person_id, project_id, role) values ($1, $2, $3) on conflict (person_id, project_id) do update set role = excluded.role',
        [id, project, role],
      )
    }
    // The rights already given out keep the map they were given with.
    const roles = new Map(this.roles.get(id))
    if (role === null) roles.delete(project)
    else roles.set(project, role)
    this.roles.set(id, roles)
    this.listener(id)
  }

  /** Removes the person with their devices, passkeys, invitations and roles; the hub's last owner stays. */
  async remove(id: string): Promise<void> {
    if (!this.held.has(id)) return
    const { affectedRows } = await this.db.query(`delete from people where id = $1 and (not owner or ${OTHER_OWNER})`, [id])
    if ((affectedRows ?? 0) === 0) throw fail('auth.lastOwner', {})
    this.held.delete(id)
    this.roles.delete(id)
    this.listener(id)
  }

  private rolesHeld(id: string): Map<string, Role> {
    const held = this.roles.get(id) ?? new Map<string, Role>()
    this.roles.set(id, held)
    return held
  }
}

const OTHER_OWNER = 'exists (select 1 from people other where other.owner and other.id <> $1)'
