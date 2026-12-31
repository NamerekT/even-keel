import { randomUUID } from 'node:crypto'
import type { CliSourceName } from './agent/cli-state.js'
import { needsCheckedCli } from './agent/providers.js'
import type { BadgeSettings } from './badge/model.js'
import type { StatusMoves } from './chain/moves.js'
import type { ChainRules } from './chain/rules.js'
import { formsOf, trackerChoices, withAllowedSite, withOwnSite, withRepo, withSwitches, withExecution, withFeed, withFeedRules, withNewProject, withSourceMoves, withoutFeed, withoutProject, withProjectForm, withRunAccount, withSavedMilestoneOrder, withRenamedLabel, withRenamedMilestone, withBadge, withLeakNorms, withSharedAccount, withReplacedAccount, withSharedForm, withNotice, withNotifications, withNotifyProject, withReports, withRuleFile, withTally, withTrackerMove, withUpdates, type Switches, type TrackerMove } from './config-form.js'
import type { RuleFilePatch, RuleRef } from './projects/ruleFiles.js'
import type { NoticeKind } from './notice/kinds.js'
import type { NotifySettings } from './notify/model.js'
import type { ReportSettings } from './reports/model.js'
import { idPrefixOf, parseConfig, readersOf, trackerKeysOf, type EvenKeelConfig } from './config.js'
import { englishOf, fail, noticeOf, type Notice } from './notice/notice.js'
import { NO_REFUSALS, type ModelRefusals } from './sessions/launch.js'
import { profileOf, type RunProfile } from './sessions/profiles.js'
import { fileOf, fileRows, type FileContents } from './settings/file.js'
import { starterProfiles, withoutProfile, withProfile } from './settings/profiles-form.js'
import { readSettings, saveSettings, settingsText, sortedRows } from './settings/store.js'
import type { Queryable, Writes } from './storage/database.js'
import type { ConfigView, FeedDraft, ProfileSwap, ProjectDraft, ProjectForm, SharedForm } from './state.js'
import type { TallyMode } from './stats/mode.js'
import type { LeakNormKey } from './stats/leaks.js'
import { ADAPTERS } from './tracker/adapters.js'
import type { UpdateSettings } from './updates/release.js'

export interface ConfigStoreOptions {
  db: Queryable
  writes: Writes
  intervalMs: number
  /** `before` — the config the service ran on until now; the same as `current` when the stored one did not parse. */
  onChange: (before: EvenKeelConfig) => void
  warn: (message: string) => void
  /** What the account folders surely do not run, asked at a move of the default agent; absent — nothing is known. */
  refusals?: () => ModelRefusals
}

/**
 * The settings and project records of the state database (BTN-199), the one reader and writer the service has: the
 * forms' writers work on the config file's shape (`fileOf`), and a write puts its rows in place of the stored ones.
 * Rows are held in memory and written behind (`Writes`), so a save applies at once and stays synchronous.
 */
export class ConfigStore {
  /** What the service runs on: the last working config, applied as a whole on the fly. */
  current: EvenKeelConfig
  error: Notice | null = null
  private contents: FileContents
  /** `settingsText` of the database as this process knows it; its own writes count from the call. */
  private stored: string
  /** This process's writes so far: a look that began before one of them read what it replaces. */
  private written = 0
  private looking = false
  private swap: ProfileSwap | undefined
  private timer: NodeJS.Timeout | undefined

  private constructor(
    private readonly options: ConfigStoreOptions,
    contents: FileContents,
  ) {
    this.current = parseConfig(fileOf(contents))
    this.contents = contents
    this.stored = settingsText(contents)
  }

  /** The stored settings; ones that do not parse throw. */
  static async open(options: ConfigStoreOptions): Promise<ConfigStore> {
    return new ConfigStore(options, await readSettings(options.db))
  }

  /** Looks at the database every `intervalMs`: a change written past this process (`config-import`) applies at once. */
  watch(): void {
    this.timer = setInterval(() => void this.look(), this.options.intervalMs)
    this.timer.unref()
  }

  stop(): void {
    clearInterval(this.timer)
  }

  async look(): Promise<void> {
    if (this.looking) return
    this.looking = true
    const written = this.written
    try {
      const contents = await readSettings(this.options.db)
      const text = settingsText(contents)
      if (written !== this.written || text === this.stored) return
      this.stored = text
      this.apply(contents)
    } catch (error) {
      this.options.warn(`config: the settings were not read from the database: ${(error as Error).message}`)
    } finally {
      this.looking = false
    }
  }

  private apply(contents: FileContents): void {
    let next: EvenKeelConfig
    try {
      next = parseConfig(fileOf(contents))
    } catch (error) {
      this.error = noticeOf(error)
      this.options.warn(`config: the settings in the database are not applied, the last working config stays: ${englishOf(this.error)}`)
      this.options.onChange(this.current)
      return
    }
    this.contents = contents
    this.changed(next)
  }

  /** The settings in the shape of the config file: what the writers and the wizard's check take. */
  raw(): Record<string, unknown> {
    return fileOf(this.contents)
  }

  view(trackerLocked: string[] = []): ConfigView {
    const readers = readersOf(this.current)
    const feeds = Object.fromEntries(Object.entries(this.current.feeds).map(([project, list]) => [project, list.map((feed) => ({ ...feed, prefix: idPrefixOf(readers, feed.id) }))]))
    return { ...formsOf(this.current), profiles: this.current.profiles, trackers: trackerChoices(), feeds, trackerLocked, ...(this.swap !== undefined && { profileSwap: this.swap }) }
  }

  /** Adds the feed to the project with a new id, by the same rule as `saveProject`; returns the id. */
  addFeed(project: string, draft: Omit<FeedDraft, 'profile'>): string {
    const id = randomUUID()
    this.write(withFeed(this.raw(), this.idOf(project), { id, ...draft }))
    return id
  }

  /** Writes the feed's own chain rule keys (BTN-553), by the same rule as `saveProject`. */
  saveFeedRules(project: string, feed: string, rules: Partial<ChainRules>): void {
    this.write(withFeedRules(this.raw(), this.idOf(project), feed, rules))
  }

  /** Writes a task source's own status moves (BTN-554): the main tracker's with `feed` null, by the same rule as `saveProject`. */
  saveMoves(project: string, feed: string | null, moves: StatusMoves): void {
    this.write(withSourceMoves(this.raw(), this.idOf(project), feed, moves))
  }

  /** Writes the project's own milestone order (BTN-792); an empty one goes back to the automatic order. */
  saveMilestoneOrder(project: string, labels: readonly string[]): void {
    this.write(withSavedMilestoneOrder(this.raw(), this.idOf(project), labels))
  }

  /** Renames a built-in milestone, or drops it (`to` null), in the project's chain rules and milestone order (BTN-1287). */
  renameMilestone(project: string, from: string, to: string | null): void {
    this.write(withRenamedMilestone(this.raw(), this.idOf(project), from, to))
  }

  /** Renames a built-in label, or drops it (`to` null), in the project's chain rules (BTN-2279). */
  renameLabel(project: string, from: string, to: string | null): void {
    this.write(withRenamedLabel(this.raw(), this.idOf(project), from, to))
  }

  /** The project's README badge (BTN-917), as the badge dialog writes it; `null` — none. */
  saveBadge(project: string, badge: BadgeSettings | null): void {
    this.write(withBadge(this.raw(), this.idOf(project), badge))
  }

  /** The project's own Leaks norms (BTN-2029), as the "Norms" modal writes them; `null` — back to Even Keel's. */
  saveLeakNorms(project: string, values: Partial<Record<LeakNormKey, number | null>>): void {
    this.write(withLeakNorms(this.raw(), this.idOf(project), values))
  }

  /** Drops the project's feed, by the same rule as `saveProject`. */
  removeFeed(project: string, feed: string): void {
    this.write(withoutFeed(this.raw(), this.idOf(project), feed))
  }

  /** Writes the project's settings, only if the whole config still parses, and applies them at once; `profile` as in `withProjectForm`. */
  saveProject(project: string, form: ProjectForm, base: ProjectForm, profile: Partial<ChainRules> = {}): void {
    this.write(withProjectForm(this.raw(), this.idOf(project), form, base, profile))
  }

  /** Moves the project to another tracker (BTN-1074, `withTrackerMove`), by the same rule as `saveProject`. */
  moveTracker(project: string, move: TrackerMove, profile: Partial<ChainRules> = {}): void {
    this.write(withTrackerMove(this.raw(), this.idOf(project), move, formsOf(this.current).projects[project]!, profile))
  }

  /** Writes the shared settings, by the same rule as `saveProject`. */
  saveShared(form: SharedForm, base: SharedForm): void {
    const next = withSharedForm(this.raw(), form, base)
    // Another default agent picked without a profile of its own choice (the setup): the Even Keel role's rule.
    if (form.provider === base.provider || form.profile !== base.profile) this.write(next)
    else this.writeRole(withRunAccount(next, form.provider, form.accounts[form.provider] ?? '', this.refusals()))
  }

  /** Writes the shared provider and its account the Even Keel role moved to, by the same rule as `saveProject`. */
  saveActive(provider: string, key: string): void {
    this.writeRole(withRunAccount(this.raw(), provider, key, this.refusals()))
  }

  /** Writes the shared pool's account of the provider alone, by the same rule as `saveProject`. */
  saveSharedAccount(provider: string, key: string): void {
    this.write(withSharedAccount(this.raw(), provider, key))
  }

  /** Every pool entry of the provider naming `from` names `to` (`withReplacedAccount`). */
  replaceAccount(provider: string, from: string, to: string): void {
    const next = withReplacedAccount(this.raw(), provider, from, to)
    if (next !== null) this.write(next)
  }

  /** Puts a launch profile in place of the one with its id, or adds it last, by the same rule as `saveProject`. */
  saveLaunchProfile(profile: RunProfile): void {
    this.write(withProfile(this.raw(), profile))
  }

  /** Drops a launch profile: every level on it goes to `by`, `null` — to the level above (`withoutProfile`). */
  removeLaunchProfile(id: string, by: string | null): void {
    this.write(withoutProfile(this.raw(), id, by))
  }

  /** A new install's first launch profiles, one per agent (`starterProfiles`); settings with profiles stay as they are. */
  seedLaunchProfiles(agents: readonly string[]): void {
    if (this.current.profiles.length === 0) this.write(starterProfiles(this.raw(), agents, this.current.provider))
  }

  /** Writes the provider's execution mode alone, by the same rule as `saveProject`. */
  saveExecution(provider: string, mode: string): void {
    this.write(withExecution(this.raw(), provider, mode))
  }

  /** "Hub address for machines" alone, as the window that adds a machine chose it (BTN-1056). */
  saveMachinesAddress(address: string): void {
    const form = this.view().shared
    this.saveShared({ ...form, machinesAddress: address }, form)
  }

  /** "Hidden skills" alone, whole: the Leaks page hides a skill few sessions call (BTN-2032). */
  saveHiddenSkills(names: string[]): void {
    const form = this.view().shared
    this.saveShared({ ...form, hiddenSkills: names }, form)
  }

  /** `parallel` alone: the own machine's capacity, set on its page (BTN-1272). */
  saveParallel(parallel: number): void {
    const form = this.view().shared
    this.saveShared({ ...form, parallel }, form)
  }

  /** The project's `width` alone: cut to its machines when one leaves its list (BTN-1571). */
  saveWidth(project: string, width: number): void {
    const form = this.view().projects[project]
    if (form === undefined) throw fail('config.unknownProject', { key: project })
    this.saveProject(project, { ...form, width }, form)
  }

  saveCli(provider: string, source: CliSourceName): void {
    const form = this.view().shared
    this.saveShared({ ...form, cli: { ...form.cli, [provider]: source } }, form)
  }

  /**
   * Back to the installed CLI after the checked copy failed, unless the provider's execution runs only on the copy
   * (BTN-610): then the copy stays chosen and its failure waits for a retry.
   */
  fallBackCli(provider: string): void {
    if (needsCheckedCli(provider, this.current.execution[provider])) {
      this.options.warn(`config: ${provider} stays on the checked CLI, execution ${this.current.execution[provider]} runs only on it`)
      return
    }
    this.saveCli(provider, 'system')
  }

  /** Writes the given switches of `updates`, by the same rule as `saveProject`. */
  saveUpdates(patch: Partial<Pick<UpdateSettings, 'check' | 'notify'>>): void {
    this.write(withUpdates(this.raw(), patch))
  }

  /** Writes the switches that differ from the current ones, by the same rule as `saveProject`. */
  saveSwitches(patch: Partial<Switches>): void {
    const changed = Object.entries(patch).filter(([key, on]) => this.current[key as keyof typeof patch] !== on)
    if (changed.length > 0) this.write(withSwitches(this.raw(), Object.fromEntries(changed)))
  }

  /** Makes `repo` the project's folder on the hub (BTN-2726), by the same rule as `saveProject`; the same one writes nothing. */
  saveRepo(project: string, repo: string): void {
    const id = this.idOf(project)
    if (this.current.projects[id] !== repo) this.write(withRepo(this.raw(), id, repo))
  }

  /** Adds a site the project's sessions open without a question (BTN-2209), by the same rule as `saveProject`; one there already writes nothing. */
  saveAllowedSite(project: string, site: string): void {
    const id = this.idOf(project)
    if (this.current.settings[id]?.browser?.allowed.includes(site) !== true) this.write(withAllowedSite(this.raw(), id, site))
  }

  /** Puts a site among the project's own or takes it off (BTN-2448), by the same rule as `saveProject`; `false` — it is so already, and nothing is written. */
  saveOwnSite(project: string, site: string, on: boolean): boolean {
    const id = this.idOf(project)
    if ((this.current.settings[id]?.browser?.own.includes(site) === true) === on) return false
    this.write(withOwnSite(this.raw(), id, site, on))
    return true
  }

  /** Writes one `notices` entry (BTN-759), by the same rule as `saveProject`: `project` — its id, `null` — Even Keel's. */
  saveNotice(project: string | null, kind: NoticeKind, shown: boolean | null): void {
    this.write(withNotice(this.raw(), project === null ? null : this.idOf(project), kind, shown))
  }

  /** Writes the switches of one rules file (BTN-2183), by the same rule as `saveProject`: `project` — its id, `null` — Even Keel's. */
  saveRuleFile(project: string | null, rule: RuleRef, patch: RuleFilePatch): void {
    this.write(withRuleFile(this.raw(), project === null ? null : this.idOf(project), rule, patch))
  }

  /** Writes the `notifications` key whole (BTN-123), by the same rule as `saveProject`. */
  saveNotifications(settings: NotifySettings): void {
    this.write(withNotifications(this.raw(), settings))
  }

  /** Writes the project's "Send" of notifications (BTN-123). */
  saveNotifyProject(project: string, on: boolean): void {
    this.write(withNotifyProject(this.raw(), this.idOf(project), on))
  }

  /** Writes the project's reports (BTN-2430) whole. */
  saveReports(project: string, settings: ReportSettings): void {
    this.write(withReports(this.raw(), this.idOf(project), settings))
  }

  saveTally(mode: TallyMode): void {
    if (this.current.tally !== mode) this.write(withTally(this.raw(), mode))
  }

  /**
   * Adds the wizard's project last, with a new id, by the same rule as `saveProject`; returns the id. `own` — settings
   * the project's entry carries from the start, as the demo's `testProject` (BTN-776); `id` — one the caller made,
   * where the entry names it (the own folder of a project without git).
   */
  addProject(draft: ProjectDraft, own: Record<string, unknown> = {}, id: string = randomUUID()): string {
    const next = withNewProject(this.raw(), draft, id, ADAPTERS, this.refusals())
    Object.assign((next.projects as Record<string, unknown>[]).at(-1)!, own)
    this.write(next)
    return id
  }

  /** Drops the project and its rows, by the same rule as `saveProject`; whether anything still holds it is the caller's to ask. */
  removeProject(project: string): void {
    this.write(withoutProject(this.raw(), this.idOf(project)))
  }

  private idOf(project: string): string {
    if (this.current.projects[project] === undefined) throw fail('config.unknownProject', { key: project })
    return project
  }

  private refusals(): ModelRefusals {
    return this.options.refusals?.() ?? NO_REFUSALS
  }

  /** Writes a move of the default agent: a profile it takes away is told to the page (`ConfigView.profileSwap`). */
  private writeRole(next: Record<string, unknown>): void {
    const was = profileOf(this.current.profiles, this.current.profile)
    const config = parseConfig(next)
    const now = profileOf(config.profiles, config.profile)
    if (was !== undefined && now !== undefined && was.id !== now.id) this.swap = { from: was.name, to: now.name, at: new Date().toISOString() }
    this.write(next)
  }

  private write(next: Record<string, unknown>): void {
    const config = parseConfig(next)
    const { records, rows } = fileRows(next, trackerKeysOf(ADAPTERS))
    const contents = { records, rows: sortedRows(rows) }
    this.written++
    this.stored = settingsText(contents)
    this.options.writes.add('the settings', saveSettings(this.options.db, contents, 'page'))
    this.contents = contents
    this.changed(config)
  }

  private changed(next: EvenKeelConfig): void {
    const before = this.current
    this.current = next
    this.error = null
    this.options.onChange(before)
  }
}
