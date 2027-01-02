import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { AccountHomes, accountsRoot, type AccountHome } from '../../src/account/homes.js'
import { readKeySpends, type SessionKeySpend } from '../../src/account/spend.js'
import { MODEL_PRICES_FILE, readModelPrices } from '../../src/agent/models-dev-prices.js'
import { readTranslationSpend } from '../../src/badge/translate.js'
import { samePath } from '../../src/paths.js'
import { taskSources } from '../../src/chain/launches.js'
import type { LaunchEntry } from '../../src/chain/model.js'
import { readNotedSnapshots, type HandoffSnapshot } from '../../src/chain/snapshots.js'
import { closedTasks, readLaunches, type ClosedTask } from '../../src/chain/store.js'
import { loadConfig } from '../../src/config.js'
import { HALTED } from '../../src/stats/tally-schema.js'
import { sqliteInMemory } from '../../src/storage/copy.js'
import { SQLITE_FILE } from '../../src/storage/database.js'
import { readStateDatabase, type StateReader } from '../../src/storage/owner.js'
import { readStateFiles } from '../../src/storage/state-files.js'
import { builtinLeftovers, builtinTasks, type BuiltinTask } from './builtin-tasks.js'
import { cataloguePrices, newestCatalogue } from './catalogue.js'
import { closedStates } from './closed-tasks.js'
import { parseConfig, parseShippedPrices, unpricedToLog, type DbSettings } from './config.js'
import { TallyDb } from './db.js'
import { refreshHandoffs } from './handoffs.js'
import { narrowedKeys } from './price-names.js'
import { pricesWords, refreshWords } from './stored.js'
import { taskMoves, type TaskMove } from './task-moves.js'
import { chatSessions, type ChatSession } from './chat-sessions.js'
import { pingsOnEpisodes, warmPings } from './warm-pings.js'
import type { StoredWarmPing } from '../../src/sessions/warm-pings.js'
import type { HulyProfiles, TimeTracker } from '../../src/stats/tally.js'
import { taskHomes } from './task-homes.js'
import { snapshotsOfFile, snapshotsOfState, type Snapshot } from './limits.js'
import { AGENT_CALLS_MARK, agentReread } from './agent-reread.js'
import { loadFile, loadRollout, type Source } from './load.js'
import { deniedLine, migratedLine } from './migrations.js'
import { launchMap, type MessageRow } from './parse.js'
import { transcriptSession } from './rule-history.js'
import { readBackup, ruleSources, skillsOf } from './rule-scan.js'
import { backfillRules, collectRuleHistory, importRuleHistory, refreshRuleChanges, snapshotRules } from './rule-steps.js'
import { copilotSources, loadCopilot } from './copilot.js'
import { copilotTurnSources } from './copilot-turns.js'
import { backfillServiceRows, SERVICE_ROWS_MARK } from './service-rows.js'
import { loadOpenCode, openCodeSources } from './opencode.js'
import { openCodeTurnSources } from './opencode-turns.js'
import { rolloutTurnSources } from './rollout-turns.js'
import { rolloutFiles, transcriptFiles } from './scan.js'
import { classifySpans, refreshSigns, refreshSteps, refreshTasks, refreshTurns, reportTaskTimes } from './steps.js'

const CHUNK_BYTES = 8 * 1024 * 1024
const EVEN_KEEL_TIMEOUT_MS = 5_000
const NARROWED_KEYS = 'narrowed_price_keys'

export type Log = (message: string) => void

// One collector run: the exit code is 1 when a file failed to load, everything else is written anyway.
// `root` — Even Keel's code, `home` — its data (the same folder in a checkout, BTN-265).
// `trackers` — the GitLab and Jira profiles the time of their tasks is written through (EKR-35).
// `shares` — the run refreshes the stored limit shares itself; inside the service it only prices its rows and leaves
// the shares to the service's one refresh for every writer (`SharesRefresh`, BTN-2150).
export async function collect(
  settings: DbSettings, root: string, home: string, log: Log, huly: HulyProfiles, trackers: TimeTracker[] = [], shares = true,
): Promise<number> {
  const started = Date.now()
  const config = parseConfig(JSON.parse(readFileSync(process.env.TALLY_CONFIG ?? join(root, 'tally', 'tally.config.json'), 'utf8')))
  const shipped = parseShippedPrices(JSON.parse(readFileSync(join(root, 'tally', 'prices.json'), 'utf8')), config.unpriced)
  const stateDir = process.env.EVEN_KEEL_STATE_DIR ?? join(home, 'state')
  const homes = new AccountHomes(process.env, accountsRoot(process.env)).all()
  const { launches: journal, handoffs: saved, repos, closed, builtin, leftovers, moves, chats = [], keySpends, translations, pings } = await evenKeelState(stateDir, log)
  const launches = launchMap(journal)
  const tasked = taskHomes(taskSources(journal), builtin, leftovers, huly)
  const { hulyOf } = tasked

  const db = await TallyDb.connect(settings)
  try {
    if (!(await db.lock())) {
      log('tally: another run holds the lock, skipping')
      return 0
    }
    const migration = await db.migrate()
    if (migration.state === 'newer') {
      log(`tally: the database is at schema v${migration.version}, this Even Keel knows up to v${migration.known}: nothing is collected until it is updated`)
      return HALTED
    }
    if (migration.state === 'denied') {
      log(deniedLine(migration))
      return HALTED
    }
    const migrated = migratedLine(migration)
    if (migrated !== null) log(migrated)
    await db.backfillActivity()
    const leakInputs = await db.backfillLeakInputs()
    if (leakInputs !== null) log(leakInputs === 'done' ? 'tally: old rows have their answer sizes and hook texts' : 'tally: filling answer sizes and hook texts of old rows, resumes next run')
    const sessionLoads = leakInputs === 'more' ? null : await db.backfillSessionLoads()
    if (sessionLoads !== null) log(sessionLoads === 'done' ?'tally: old sessions have their loaded MCP servers and skills' : 'tally: filling loaded MCP servers and skills of old sessions, resumes next run')
    await db.backfillIdleNotices()
    await db.syncPrices(config.prices, shipped)
    await db.writeLlmCosts(translations ?? [])

    const projects = repos ?? trackedProjects(home, log)
    const ruleScan = await ruleSources(homes, projects.map((project) => project.repo), homedir(), log)
    const ruleFiles = ruleScan.sources
    const rules = { home: homedir(), skills: skillsOf(ruleFiles) }
    const accountDirs = new Map(homes.map((home) => [home.key, home.dir]))
    const contextOf = (source: Source) => {
      const session = transcriptSession(source.path)
      const dir = join(accountDirs.get(source.account)!, 'file-history', session)
      return { account: source.account, launches, rules: { ...rules, history: { session, dir, read: readBackup } } }
    }
    const sources = await transcriptFiles(homes)
    await backfillRules(db, sources, contextOf, CHUNK_BYTES, log)
    await backfillServiceRows(sources, {
      done: () => db.meta(SERVICE_ROWS_MARK),
      finish: (version) => db.setMeta(SERVICE_ROWS_MARK, version),
      write: (batch) => db.writeServiceRows(batch),
    }, CHUNK_BYTES, log)
    const stored = await db.files()
    let files = 0
    let lines = 0
    let failed = 0
    const rollouts = await rolloutFiles(homes)
    const openCode = openCodeSources(homes)
    const copilot = await copilotSources(homes)
    const reread = await agentReread(db, { done: () => db.meta(AGENT_CALLS_MARK), finish: (version) => db.setMeta(AGENT_CALLS_MARK, version) })
    const earlier = (path: string) => reread.stored(stored.get(path))
    const loads = [
      ...sources.map((source) => () => loadFile(source, stored.get(source.path), db, contextOf(source), CHUNK_BYTES)),
      ...rollouts.map((source) => () => loadRollout(source, earlier(source.path), reread.store, { account: source.account, launches })),
      ...openCode.map((source) => () => loadOpenCode(source, earlier(source.path), reread.store, { account: source.account, launches })),
      ...copilot.map((source) => () => loadCopilot(source, earlier(source.path), reread.store, { account: source.account, launches })),
    ]
    const paths = [...sources, ...rollouts, ...openCode, ...copilot].map((source) => source.path)
    for (const [index, load] of loads.entries()) {
      try {
        const read = await load()
        if (read > 0) files++
        lines += read
      } catch (error) {
        failed++
        log(`tally: ${paths[index]}: ${(error as Error).message}`)
      }
    }
    await reread.finish()
    const forgotten = await db.forgetFilesExcept(paths)
    const relabeled = await db.syncLaunches(launches)
    await db.syncTaskSources(tasked.sources)
    if (keySpends !== undefined) await db.syncKeySpends(keySpends)
    const pinged = pings === undefined ? 0 : await db.syncWarmPings(pingsOnEpisodes(pings, launches))
    const downloaded = readModelPrices(join(stateDir, MODEL_PRICES_FILE))
    const catalogue = downloaded?.prices ?? newestCatalogue(homes)
    const wanted = await db.catalogueWanted(config.unpriced)
    const cataloguePriced = catalogue === undefined ? [] : cataloguePrices(catalogue, wanted)
    await db.syncCataloguePrices(cataloguePriced, wanted)
    await logNarrowedKeys(db, config.prices.map((price) => price.model), log)
    // A built-in task read whole is not given the archive's older state on top.
    const readWhole = new Set(builtin.map((task) => task.task))
    await db.syncClosedTasks(closedStates(closed.filter((each) => !readWhole.has(each.task)), journal))
    await db.writeTasks([], builtin)
    await db.syncOwnedTasks(tasked.owned)
    await db.syncTaskMoves(moves)
    await db.syncChatSessions(chats)
    await db.fillSessionFolders()
    if ((await db.meta('efforts')) === null) {
      log(`tally: ${await db.fillEfforts()} older messages given their effort level`)
      await db.setMeta('efforts', new Date().toISOString())
    }
    const prompted = await db.fillPrompts()
    const handoffs = await refreshHandoffs(db, saved, sources, journal)
    const snapshots = await db.addSnapshots(await limitSnapshots(config.evenKeelUrl, stateDir, homes, log))
    const repaired = await db.repairGlobalRuleSnapshots()
    if (repaired > 0) log(`tally: removed ${repaired} false global rule snapshots from the 2026-10-28 account scan`)
    const versions = await snapshotRules(db, ruleScan, new Date())
    const history = await collectRuleHistory(db, homes, projects, homedir(), log)
    const changes = await refreshRuleChanges(db)
    const imported = await importRuleHistory(db, resolve(root, config.ruleHistory ?? join(stateDir, 'rule-history.jsonl')), log)
    const signed = await refreshSigns(db, config.signs)
    const turnSources = [...rolloutTurnSources(rollouts), ...(await openCodeTurnSources(openCode)), ...copilotTurnSources(copilot)]
    const turned = await refreshTurns(db, turnSources, (path, error) => {
      failed++
      log(`tally: turns of ${path}: ${(error as Error).message}`)
    })
    const stepped = await refreshSteps(db, config.steps)
    const tasks = await refreshTasks(db, hulyOf, log)
    const reports = await reportTaskTimes(db, config.reportsSince, hulyOf, trackers, log, tasked.owned)
    const classified = await classifySpans(db, config.classify, log)
    const storing = Date.now()
    const kept = shares ? refreshWords(await db.refreshStored(), (Date.now() - storing) / 1000) : pricesWords(await db.syncStoredPrices())
    const unpriced = unpricedToLog(await db.unpricedModels(), config.unpriced)
    if (unpriced.length > 0) {
      const where = downloaded !== undefined ? `models.dev's prices of ${new Date(downloaded.at).toISOString().slice(0, 10)} have none either`
        : catalogue !== undefined ? "models.dev's prices were not downloaded yet, OpenCode's copy has none either" : "models.dev's prices were not downloaded yet"
      log(`tally: no price for ${unpriced.join(', ')} — add them to "prices" of tally.config.json (${where})`)
    }

    const seconds = ((Date.now() - started) / 1000).toFixed(1)
    log(
      `tally: ${paths.length} files (${rollouts.length} Codex, ${openCode.length} OpenCode, ${copilot.length} Copilot),${files} read, ${lines} lines, ${failed} failed, ${forgotten} forgotten, ` +
        `${relabeled} sessions relabeled, ${cataloguePriced.length} catalogue prices, ${keySpends?.length ?? 'no'} key spends, ${pings?.length ?? 'no'} keep-warm pings,${prompted} prompts, ${handoffs} handoffs, ${snapshots} limit snapshots,` +
        `${ruleFiles.length} rule files (${versions} new versions, ${history} from git, ${changes} new changes), ${imported} imported rule sets, ` +
        `${signed.sessions} sessions signed (${signed.spans} spans), ${turned} sessions split into turns, ${stepped} into steps, ${tasks} Huly tasks, ${builtin.length} built-in tasks, ${moves.length} moved tasks, ${chats.length} chat sessions, ${reports} time reports, ${classified} spans classified, ${kept}, ${seconds} s`,
    )
    return failed > 0 ? 1 : 0
  } finally {
    await db.close()
  }
}

/** A user's key was a prefix before step 36: where it no longer covers a model, the log says how to name a family, once per change. */
async function logNarrowedKeys(db: TallyDb, keys: string[], log: Log): Promise<void> {
  const narrowed = keys.length === 0 ? [] : narrowedKeys(keys, await db.models())
  const words = narrowed.join(', ')
  if (words === ((await db.meta(NARROWED_KEYS)) ?? '')) return
  if (narrowed.length > 0) log(`tally: a key of "prices" in tally.config.json is one model now: ${words} no longer price longer names — end a key with * for a family (${narrowed[0]}*)`)
  await db.setMeta(NARROWED_KEYS, words)
}

/**
 * The launch log and the handoff snapshots from Even Keel's database, through the service's port while it runs.
 * Without one — a merge reaches the collector before the service restarts and imports the old state — from the
 * `node:sqlite` file of versions 1–2, otherwise from the v0.1 files of the state folder. `repos` — the folders and
 * branches of the projects of the database (BTN-199); `undefined` without it, when the config file still holds them.
 * `closed` — the archive of closed tasks (BTN-330), only in the database. `keySpends` — the real spends of sessions
 * on their keys (BTN-860); `undefined` when not read, so the copy Tally holds stays.
 */
async function evenKeelState(stateDir: string, log: Log): Promise<EvenKeelState> {
  try {
    const database = await readStateDatabase(stateDir)
    const reader = database ?? (await legacyReader(stateDir))
    if (reader === undefined) {
      const files = readStateFiles(stateDir)
      return { launches: files?.launches ?? [], handoffs: files?.handoffs ?? [], closed: [], builtin: [], leftovers: [], moves: [] }
    }
    try {
      const repos = database === undefined ? undefined : (await reader.db.query<TrackedProject>('select repo, branch from projects order by position')).rows
      const closed = database === undefined ? [] : await closedTasks(reader.db)
      const builtin = database === undefined ? [] : await builtinTasks(reader.db)
      const leftovers = database === undefined ? [] : await builtinLeftovers(reader.db)
      const moves = database === undefined ? [] : await taskMoves(reader.db)
      const chats = database === undefined ? [] : await chatSessions(reader.db)
      // A service on the code before step 35 has no table yet: the rest of the state is read all the same.
      const keySpends = database === undefined ? undefined : await readKeySpends(reader.db).catch(() => undefined)
      const translations = database === undefined ? undefined : await readTranslationSpend(reader.db)
      const pings = database === undefined ? undefined : await warmPings(reader.db)
      return { launches: await readLaunches(reader.db), handoffs: await readNotedSnapshots(reader.db), repos, closed, builtin, leftovers, moves, chats, keySpends, translations, pings }
    } finally {
      await reader.close()
    }
  } catch (error) {
    log(`tally: Even Keel's launch log is not read (${(error as Error).message})`)
    return { launches: [], handoffs: [], closed: [], builtin: [], leftovers: [], moves: [] }
  }
}

/**
 * `builtin` — the built-in tracker's tasks (BTN-785), only in the database; `leftovers` — the old ids of the rows a
 * switch off it left behind (BTN-1497); `moves` — the old ids of the copied ones (BTN-1076); `chats` — the sessions of
 * project chats (BTN-1233).
 */
type EvenKeelState = { launches: LaunchEntry[]; handoffs: HandoffSnapshot[]; repos?: TrackedProject[]; closed: ClosedTask[]; builtin: BuiltinTask[]; leftovers: string[]; moves: TaskMove[]; chats?: ChatSession[]; keySpends?: SessionKeySpend[]; translations?: MessageRow[]; pings?: StoredWarmPing[] }

async function legacyReader(stateDir: string): Promise<StateReader | undefined> {
  const file = join(stateDir, SQLITE_FILE)
  if (!existsSync(file)) return undefined
  const db = await sqliteInMemory(file)
  return { db, close: () => db.close() }
}

type TrackedProject = { repo: string; branch: string }

function trackedProjects(home: string, log: Log): TrackedProject[] {
  const file = process.env.EVEN_KEEL_CONFIG ?? join(home, 'even-keel.config.json')
  try {
    const config = loadConfig(file)
    return Object.entries(config.projects).map(([key, repo]) => ({ repo, branch: config.settings[key]!.branch }))
  } catch (error) {
    log(`tally: no Even Keel projects for rule files (${(error as Error).message})`)
    return []
  }
}

async function limitSnapshots(evenKeelUrl: string, stateDir: string, homes: AccountHome[], log: Log): Promise<Snapshot[]> {
  const url = process.env.EVEN_KEEL_URL ?? evenKeelUrl
  try {
    const response = await fetch(new URL('/api/state', url), { signal: AbortSignal.timeout(EVEN_KEEL_TIMEOUT_MS) })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return snapshotsOfState(await response.json())
  } catch (error) {
    log(`tally: Even Keel at ${url} gave no limits (${(error as Error).message}), reading rate-limits.json`)
  }
  try {
    const raw: unknown = JSON.parse(readFileSync(join(stateDir, 'rate-limits.json'), 'utf8'))
    return snapshotsOfFile(raw, (dir) => homes.find((home) => dir === null ? home.key === 'global' : samePath(home.dir, dir))?.key)
  } catch {
    return []
  }
}
