import { isEmptyLevel, levelsOn, type MachineLevels, type RunLevel, type RunLevels } from '../sessions/runs.js'
import type { Queryable } from '../storage/database.js'
import { setStateValue, stateValue } from '../storage/service-state.js'

const KEY = 'machines.runLevels'

/**
 * What each machine elsewhere says of its sessions between the task and the hub (BTN-2106, `docs/sessions/models.md`,
 * "A machine's levels"). Kept in `service_state` (`machines.runLevels`) and read once by `load`: the chain asks at every
 * step and cannot wait for a query. An empty level is not kept.
 */
export class RunLevelStore {
  private levels: Record<string, MachineLevels> = {}

  constructor(private readonly db: Queryable) {}

  async load(): Promise<void> {
    const value = await stateValue(this.db, KEY)
    this.levels = isLevels(value) ? value : {}
  }

  all(): Record<string, MachineLevels> {
    return this.levels
  }

  of(machine: string): MachineLevels {
    return this.levels[machine] ?? { projects: {} }
  }

  on(machine: string, project: string | undefined): RunLevels {
    return levelsOn(this.of(machine), project)
  }

  /** Whether one of the machines has a level under the project's, or with no project under the shared one: `RunSettings.varies`. */
  varies(project: string | undefined, machines: readonly string[]): boolean {
    return machines.some((machine) => Object.keys(this.on(machine, project)).length > 0)
  }

  /** `project` `null` — the machine's own level. */
  async save(machine: string, project: string | null, level: RunLevel): Promise<void> {
    const { own, projects } = this.of(machine)
    await this.write({ ...this.levels, [machine]: project === null ? { own: level, projects } : { ...(own !== undefined && { own }), projects: { ...projects, [project]: level } } })
  }

  /** The level of the project on `from` as `to`'s too; none there — none here. */
  async copy(project: string, from: string, to: string): Promise<void> {
    await this.save(to, project, this.of(from).projects[project] ?? { profile: null, account: null })
  }

  /** Keeps the levels only of these machines and, on each, of its projects. */
  async keep(machines: Readonly<Record<string, readonly string[]>>): Promise<void> {
    const kept = Object.entries(this.levels).flatMap(([machine, { projects, ...own }]) =>
      machines[machine] === undefined ? [] : [[machine, { ...own, projects: Object.fromEntries(Object.entries(projects).filter(([project]) => machines[machine]!.includes(project))) }] as const],
    )
    if (JSON.stringify(kept) !== JSON.stringify(Object.entries(this.levels))) await this.write(Object.fromEntries(kept))
  }

  /** Every level on the profile goes to `by`; `null` — to what the level above says. */
  async replaceProfile(id: string, by: string | null): Promise<void> {
    if (!JSON.stringify(this.levels).includes(JSON.stringify(id))) return
    const moved = (level: RunLevel): RunLevel => (level.profile === id ? { ...level, profile: by } : level)
    await this.write(
      Object.fromEntries(
        Object.entries(this.levels).map(([machine, { own, projects }]) => [
          machine,
          { ...(own !== undefined && { own: moved(own) }), projects: Object.fromEntries(Object.entries(projects).map(([project, level]) => [project, moved(level)])) },
        ]),
      ),
    )
  }

  /** In memory at once, so the next brief and the chain's next step have it; the write starts with it. */
  private async write(levels: Record<string, MachineLevels>): Promise<void> {
    this.levels = Object.fromEntries(
      Object.entries(levels).flatMap(([machine, { own, projects }]) => {
        const kept = Object.fromEntries(Object.entries(projects).filter(([, level]) => !isEmptyLevel(level)))
        const mine = own === undefined || isEmptyLevel(own) ? undefined : own
        return mine === undefined && Object.keys(kept).length === 0 ? [] : [[machine, { ...(mine !== undefined && { own: mine }), projects: kept }]]
      }),
    )
    await setStateValue(this.db, KEY, this.levels)
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)

const isLevel = (value: unknown): value is RunLevel =>
  isRecord(value)
  && (value.profile === null || typeof value.profile === 'string')
  && (value.account === null || (isRecord(value.account) && typeof value.account.provider === 'string' && typeof value.account.key === 'string'))

function isLevels(value: unknown): value is Record<string, MachineLevels> {
  return isRecord(value) && Object.values(value).every((each) => isRecord(each) && (each.own === undefined || isLevel(each.own)) && isRecord(each.projects) && Object.values(each.projects).every(isLevel))
}
