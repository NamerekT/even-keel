import { randomUUID } from 'node:crypto'
import { copyFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CODEX_ACCOUNT, GLOBAL_ACCOUNT } from '../account/model.js'
import { isTransport } from '../account/transport.js'
import { slotOfModel } from '../agent/model-slots.js'
import { OPENCODE } from '../opencode/name.js'
import { parseConfig, RULE_KEYS, withIds } from '../config.js'
import { fail } from '../notice/notice.js'
import { writeAtomic } from './atomic.js'
import { packageOverrides } from './package-settings.js'
import { openCodeVendorOf, profilesMove, type VendorOf } from './profiles-move.js'
import { isRecord, renameChainProjects } from './projects.js'
import { isVersionLine, refuseNewer, SCHEMA_VERSION, versionOf } from './schema.js'

export interface UpgradeOptions {
  configFile: string
  stateDir: string
  log: (line: string) => void
  newId?: () => string
  /** How a new file is written; a test makes it fail midway. */
  write?: (file: string, text: string) => void
}

interface Stored {
  file: string
  text: string
  version: number
  value: unknown
}

interface Rewrite {
  file: string
  from: number
  before: string
  after: string
}

/**
 * Brings the config and the files of `state/` to the current schema version before anything else reads them — all of
 * them or none: a file newer than the code, a broken one or a project of the state the config lacks stops it before
 * the first write. Each rewritten file keeps a copy `<file>.v<N>.bak`. Steps are never removed: an install of any
 * older version gets to the current one step by step.
 */
export function upgradeStorage(options: UpgradeOptions): void {
  const { configFile, stateDir, log, newId = randomUUID, write = writeAtomic } = options
  const config = readStored(configFile)
  const chain = readStored(join(stateDir, 'chain.json'))
  const questions = readStored(join(stateDir, 'questions.json'))
  const account = readStored(join(stateDir, 'account.json'))
  const launches = readLaunchLog(join(stateDir, 'launches.jsonl'))
  const packages = readStored(join(stateDir, 'packages.json'))
  const files = [config, chain, questions, account, launches, packages].filter((stored) => stored !== undefined)
  for (const stored of files) refuseNewer(stored.file, stored.version)

  const rewrites: Rewrite[] = []
  const rewrite = (stored: Stored, after: string) => {
    if (after !== stored.text) rewrites.push({ file: stored.file, from: stored.version, before: stored.text, after })
  }

  const active = account !== undefined && account.version < 8 && isRecord(account.value) ? account.value.active : undefined
  let raw: unknown = { projects: [] }
  if (config !== undefined) {
    raw = withIds(currentConfig(config.value, typeof active === 'string' ? active : GLOBAL_ACCOUNT), newId).raw
    rewrite(config, raw === config.value ? config.text : jsonText(raw))
  }
  if (rewrites.length === 0 && files.every((stored) => stored.version === SCHEMA_VERSION)) return
  if (config !== undefined) parseConfig(raw)
  const ids = idsOf(raw)
  const idOf = (file: string) => (project: string) => {
    const id = ids[project]
    if (id === undefined) throw fail('storage.unknownProject', { file, project })
    return id
  }
  if (chain !== undefined && chain.version < 2) rewrite(chain, jsonText(stamped(renameChainProjects(asRecord(chain), idOf(chain.file)))))
  if (questions !== undefined && questions.version < 2) rewrite(questions, jsonText({ version: SCHEMA_VERSION, questions: Array.isArray(questions.value) ? questions.value : [] }))
  if (account !== undefined && account.version < 8) {
    const { active: _moved, ...rest } = asRecord(account)
    rewrite(account, jsonText(stamped(transportsMoved(bgChosen(rest)))))
  }
  if (launches !== undefined && launches.version < 2) {
    const rename = idOf(launches.file)
    const entries = (launches.value as Record<string, unknown>[]).map((entry) => ({ ...entry, project: rename(String(entry.project)) }))
    rewrite(launches, [{ version: SCHEMA_VERSION }, ...entries].map((line) => `${JSON.stringify(line)}\n`).join(''))
  }
  // v2 → v3: the launch log gains the red commit of a fix's launch and its outcome (BTN-153), optional fields an older
  // reader does without; every file only takes the new version.
  // v3 → v4: the same restamp, for the user's name of an account in `account.json` (`AccountRecord.name`).
  // v4 → v5: the same, for `commands.afterGreen` in the config and the commit they last ran on in the chain's `ci` (BTN-156).
  // v5 → v6: the same, for `agent` and `codexModel` of a project in the config and the Codex sessions of `state/codex/` (BTN-168).
  // v6 → v7: the same, for `codexBypassSandbox` of a project in the config (BTN-171).
  // v7 → v8: the config by `configV8`, the account file without `active`; the other files are restamped, and the launch
  // log gains the optional `fallback` of a launch (BTN-173).
  // v8 → v9: a new file, `state/packages.json` (BTN-174), which the service seeds when it is missing; the others are
  // restamped, `account.json` too.
  // v9 → v10: every file is restamped, for the optional `transport` of an account in `account.json` and the SDK
  // sessions of `state/claude-sdk/` (BTN-239).
  // v10 → v11: `account.json` by `bgChosen`, the others restamped (BTN-302).
  // v11 → v12: `account.json` by `transportsMoved`, the others restamped (BTN-353).
  // v12 → v13: the config by `trackersOwned`, the others restamped (BTN-345).
  // v13 → v14: package settings become user overrides, with defaults read from each install (BTN-434).
  // v14 → v15: additive Protection settings; omitted fields keep the built-in defaults.
  // v15 → v16: additive OpenCode Protection patterns; omitted fields inherit an empty custom list.
  // v16 → v17: model prompt keys become provider / model patterns.
  // v17 → v18: restamp for optional release reasons and blockers in shelved tasks, and their handover causes.
  // v38 → v39: a package's optional `scripts` and an install's (BTN-1131); omitted means npm runs no install scripts,
  // so only the version changes.
  // v42 → v43: the optional `major` of an OpenCode session's record (BTN-2329); only the version changes.
  // v43 → v44: a project's `color` may be an own `#rrggbb` (BTN-2668); a slot stays as it is, so only the version changes.
  // v44 → v45: the optional `late` and `retries` of a project's CI state (`ci[<project>]`, BTN-2683); omitted means no
  // late watch and no reruns, so only the version changes.
  if (packages !== undefined && packages.version < SCHEMA_VERSION) {
    const record = asRecord(packages)
    rewrite(packages, jsonText(stamped(packages.version < 14 ? packageOverrides(record) : record)))
  }
  for (const stored of [chain, questions]) {
    if (stored !== undefined && stored.version >= 2 && stored.version < SCHEMA_VERSION) rewrite(stored, jsonText(restamped(stored)))
  }
  if (account !== undefined && account.version >= 8 && account.version < SCHEMA_VERSION) {
    const record = asRecord(account)
    rewrite(account, jsonText(stamped(transportsMoved(account.version < 11 ? bgChosen(record) : record))))
  }
  if (launches !== undefined && launches.version >= 2 && launches.version < SCHEMA_VERSION) {
    rewrite(launches, launches.text.replace(/^[^\n]*\n?/, `${JSON.stringify({ version: SCHEMA_VERSION })}\n`))
  }
  if (rewrites.length === 0) return

  for (const each of rewrites) copyFileSync(each.file, copyOf(each))
  const written: Rewrite[] = []
  for (const each of rewrites) {
    try {
      written.push(each)
      write(each.file, each.after)
    } catch (error) {
      for (const done of written) writeAtomic(done.file, done.before)
      throw fail('storage.writeFailed', { file: each.file }, {}, { cause: error })
    }
  }
  for (const each of rewrites) {
    if (each.from === SCHEMA_VERSION) log(`storage: gave an id to the projects of ${each.file} without one, the previous file is kept at ${copyOf(each)}`)
    else log(`storage: ${each.file} is now v${SCHEMA_VERSION}, the v${each.from} file is kept at ${copyOf(each)}`)
  }
}

/**
 * A config of an older schema brought to the current one, as the start brings the file: also what `config-import`
 * reads. `active` — the active account of an `account.json` older than v8, which v8 moved into the config; `newId` —
 * the ids of the launch profiles v42 makes.
 */
export function currentConfig(raw: unknown, active: string = GLOBAL_ACCOUNT, newId: () => string = randomUUID, vendorOf?: VendorOf): unknown {
  const version = versionOf(raw)
  const upgraded = version < 2 ? configV2(raw) : version < SCHEMA_VERSION && isRecord(raw) ? stamped(raw) : raw
  const moved = version < 8 ? configV8(upgraded, active) : upgraded
  const owned = version < 13 ? trackersOwned(moved) : moved
  const protectedConfig = version < 15 ? configV15(owned) : owned
  const openCode = version < 16 ? configV16(protectedConfig) : protectedConfig
  const prompts = version < 17 ? configV17(openCode) : openCode
  const windows = version < 19 ? configV19(prompts) : prompts
  const groups = version < 20 ? trackerGroupsOwned(windows) : windows
  const cli = version < 21 ? cliChecked(groups) : groups
  const sdk = version < 22 ? sdkChecked(cli) : cli
  // v23 → v24: a project's `statusMoves` and a feed's `moves` (BTN-554) are optional; the restamp above is all it takes.
  // v24 → v25: optional project consent `trustClaude`; omitted means false, so existing projects keep manual trust.
  // v26 → v27: optional `notices`, Even Keel's and a project's (BTN-759); the restamp above is all it takes.
  // v28 → v29: optional project `testProject` (BTN-206), false when omitted; only the version changes.
  // v29 → v30: nullable `codexAutoCompactWindow` at both levels and a Codex session's optional `contextWindow` (BTN-810);
  // omitted keeps the model's own window, so only the version changes.
  // v30 → v31: nullable `openCodeAutoCompactWindow` at both levels (BTN-856); omitted keeps the model's own window,
  // so only the version changes. An OpenCode session's `contextWindow` is the Codex record's field of v30.
  // v31 → v32: optional `ci.rerunFailed` at both levels (BTN-846); omitted takes the default, on, so only the version changes.
  // v32 → v33: the optional `afterGreenRun` of a project's CI state in `state/chain.json` (BTN-829); omitted means no run
  // seen yet, so only the version changes.
  // v33 → v34: a project's optional `milestoneOrder` (BTN-792); omitted keeps the automatic order, so only the version changes.
  // v34 → v35: a project's optional `badge` (BTN-915); omitted means no badge is pushed, so only the version changes.
  // v39 → v40: the optional `conflict` of a carry session in `state/chain.json` (`ci[<project>].carry`, EKR-135); omitted
  // means the page shows dashes for the conflict, so only the version changes.
  const feeds = version < 23 ? feedsRuled(sdk) : sdk
  const trusted = version < 26 ? automaticTrust(feeds) : feeds
  const kept = version < 28 ? manualKept(trusted) : trusted
  const defaulted = version < 36 ? manualDefaultKept(kept) : kept
  const unlabelled = version < 37 ? runLabelsDropped(defaulted) : defaulted
  const slotted = version < 38 ? openCodeModelsSlotted(unlabelled) : unlabelled
  const scaled = version < 41 ? contextWindowDropped(slotted) : slotted
  return version < 42 ? launchProfiled(scaled, newId, vendorOf) : scaled
}

function contextWindowDropped(raw: unknown): unknown {
  if (!isRecord(raw) || !isRecord(raw.context) || !('window' in raw.context)) return raw
  const { window: _, ...context } = raw.context
  return { ...raw, context }
}

/**
 * v41 → v42: the models, the models' prompts and the compaction windows become launch profiles (BTN-2104,
 * `profilesMove`), each level naming the one it ended up with. A file that has profiles and no version keeps them.
 */
export function launchProfiled(raw: unknown, newId: () => string = randomUUID, vendorOf: VendorOf = openCodeVendorOf(process.env)): unknown {
  if (!isRecord(raw)) return raw
  return stamped('profiles' in raw ? raw : profilesMove(raw, vendorOf, newId).config)
}

/**
 * v37 → v38: an OpenCode model is kept by the provider its account signs in to (BTN-984), `models["opencode/openai"]`,
 * so `models.opencode` goes to the slot its prefix names (`slotOfModel`), at Even Keel's level and in every project. A
 * slot already filled keeps its own model.
 */
export function openCodeModelsSlotted(raw: unknown): unknown {
  if (!isRecord(raw)) return raw
  const slotted = (entry: Record<string, unknown>): Record<string, unknown> => {
    if (!isRecord(entry.models) || typeof entry.models[OPENCODE] !== 'string') return entry
    const { [OPENCODE]: model, ...rest } = entry.models
    const slot = slotOfModel(model as string)
    return { ...entry, models: { ...rest, [slot]: rest[slot] ?? model } }
  }
  const shared = slotted(raw)
  if (!Array.isArray(shared.projects)) return stamped(shared)
  return stamped({ ...shared, projects: shared.projects.map((project: unknown) => (isRecord(project) ? slotted(project) : project)) })
}

/**
 * v36 → v37: the tasks' run labels are no longer read (BTN-983), so `modelLabels` goes from Even Keel's level and from
 * every project. What a task runs on is its run in the state database; the labels stay in the tracker.
 */
export function runLabelsDropped(raw: unknown): unknown {
  if (!isRecord(raw)) return raw
  const { modelLabels: _shared, ...rest } = raw
  if (!Array.isArray(rest.projects)) return stamped(rest)
  const projects = rest.projects.map((project: unknown) => {
    if (!isRecord(project)) return project
    const { modelLabels: _own, ...kept } = project
    return kept
  })
  return stamped({ ...rest, projects })
}

/**
 * v35 → v36: `Manual` is no longer the default excluded label (BTN-971); a file that left Even Keel's list out and so
 * relied on it gets `["Manual"]` written, so the same tasks stay out. A list the file names is left as it is.
 */
export function manualDefaultKept(raw: unknown): unknown {
  if (!isRecord(raw)) return raw
  if ('chain' in raw && !isRecord(raw.chain)) return stamped(raw)
  const chain = isRecord(raw.chain) ? raw.chain : {}
  return stamped('excludedLabels' in chain ? raw : { ...raw, chain: { ...chain, excludedLabels: ['Manual'] } })
}

const MANUAL_LABELS = ['Manual', 'Вручную']

/**
 * v27 → v28: `Manual` and `Вручную` kept a task out whatever the lists said, and no label does now (BTN-758); every
 * list of excluded labels — Even Keel's, a project's, a feed's — gets the two it lacks, and Even Keel's is written where
 * the file had none, so the same tasks stay out.
 */
export function manualKept(raw: unknown): unknown {
  if (!isRecord(raw)) return raw
  const kept = (list: unknown) => {
    if (!Array.isArray(list)) return list
    const has = (name: string) => list.some((each) => typeof each === 'string' && each.trim().toLocaleLowerCase() === name.toLocaleLowerCase())
    return [...list, ...MANUAL_LABELS.filter((name) => !has(name))]
  }
  const ruled = (owner: Record<string, unknown>) =>
    isRecord(owner.chain) && 'excludedLabels' in owner.chain ? { ...owner, chain: { ...owner.chain, excludedLabels: kept(owner.chain.excludedLabels) } } : owner
  const chain = isRecord(raw.chain) ? raw.chain : 'chain' in raw ? undefined : {}
  const shared = chain === undefined ? raw : ruled({ ...raw, chain: 'excludedLabels' in chain ? chain : { ...chain, excludedLabels: [] } })
  if (!Array.isArray(raw.projects)) return stamped(shared)
  const projects = raw.projects.map((project: unknown) => {
    if (!isRecord(project)) return project
    const own = ruled(project)
    return Array.isArray(own.feeds) ? { ...own, feeds: own.feeds.map((feed: unknown) => (isRecord(feed) ? ruled(feed) : feed)) } : own
  })
  return stamped({ ...shared, projects })
}

/** v25 → v26: Claude background launches always trust the checkout; project consent is no longer a setting. */
export function automaticTrust(raw: unknown): unknown {
  if (!isRecord(raw)) return raw
  if (!Array.isArray(raw.projects)) return stamped(raw)
  const projects = raw.projects.map((project: unknown) => {
    if (!isRecord(project)) return project
    const { trustClaude: _removed, ...rest } = project
    return rest
  })
  return stamped({ ...raw, projects })
}

/**
 * v22 → v23: a feed keeps its own chain rules and the project's no longer reach its tasks (BTN-553); each feed of a
 * project with rules of its own gets a copy of them, so it takes the same tasks as before.
 */
export function feedsRuled(raw: unknown): unknown {
  if (!isRecord(raw)) return raw
  if (!Array.isArray(raw.projects)) return stamped(raw)
  const projects = raw.projects.map((project: unknown) => {
    if (!isRecord(project) || !Array.isArray(project.feeds) || !isRecord(project.chain)) return project
    const own = Object.fromEntries(RULE_KEYS.flatMap((key) => (isRecord(project.chain) && key in project.chain ? [[key, project.chain[key]]] : [])))
    if (Object.keys(own).length === 0) return project
    return { ...project, feeds: project.feeds.map((feed: unknown) => (isRecord(feed) && !('chain' in feed) ? { ...feed, chain: own } : feed)) }
  })
  return stamped({ ...raw, projects })
}

/**
 * v21 → v22: the Agent SDK of Claude runs only on the checked CLI (BTN-610); `execution.claude: sdk` writes
 * `cli.claude: checked`, where the file had it on the installed CLI or left it to that default.
 */
export function sdkChecked(raw: unknown): unknown {
  if (!isRecord(raw)) return raw
  if (!isRecord(raw.execution) || raw.execution.claude !== 'sdk' || ('cli' in raw && !isRecord(raw.cli))) return stamped(raw)
  return stamped({ ...raw, cli: { ...(isRecord(raw.cli) ? raw.cli : {}), claude: 'checked' } })
}

/**
 * v20 → v21: the default of `cli` became `system` (BTN-603); a provider the file left out ran on the checked copy, so
 * it gets `checked` written and its sessions do not move to the installed CLI.
 */
export function cliChecked(raw: unknown): unknown {
  if (!isRecord(raw)) return raw
  if ('cli' in raw && !isRecord(raw.cli)) return stamped(raw)
  const cli = isRecord(raw.cli) ? raw.cli : {}
  return stamped({ ...raw, cli: { ...Object.fromEntries(['claude', 'codex', 'opencode', 'copilot'].map((provider) => [provider, 'checked'])), ...cli } })
}

/** v19 → v20: the one tracker group of Protection becomes a group per tracker; a disabled one disables them all (BTN-541). */
export function trackerGroupsOwned(raw: unknown): unknown {
  if (!isRecord(raw)) return raw
  const split = (protection: unknown) => isRecord(protection) && Array.isArray(protection.disabled) ? { ...protection, disabled: trackerGroupsSplit(protection.disabled) } : protection
  const projects = Array.isArray(raw.projects) ? raw.projects.map((project: unknown) => isRecord(project) && 'protection' in project ? { ...project, protection: split(project.protection) } : project) : raw.projects
  return stamped({ ...raw, ...('protection' in raw ? { protection: split(raw.protection) } : {}), ...('projects' in raw ? { projects } : {}) })
}

function trackerGroupsSplit(disabled: unknown[]): unknown[] {
  return disabled.flatMap((group) => group === 'deleteTracker' ? ['deleteHuly', 'deleteGithub', 'deleteGitlab', 'deleteLinear', 'deleteJira'] : [group])
}

/** v18 → v19: an omitted chain compaction window still uses the account's; no override is written. */
function configV19(raw: unknown): unknown {
  return isRecord(raw) ? stamped(raw) : raw
}

/** v16 → v17: an old model key was provider-independent, even when its text happens to name a provider. */
function configV17(raw: unknown): unknown {
  if (!isRecord(raw) || !isRecord(raw.modelPrompts)) return raw
  return { ...raw, modelPrompts: Object.fromEntries(Object.entries(raw.modelPrompts).map(([model, prompt]) => [`* | ${model}`, prompt])) }
}

/** v15 → v16: OpenCode rules are additive; keep the shared and project Protection overrides intact. */
function configV16(raw: unknown): unknown {
  return isRecord(raw) ? stamped(raw) : raw
}

/** v14 → v15: Protection is additive; omitted fields inherit the built-in rules without writing a settings override. */
function configV15(raw: unknown): unknown {
  return isRecord(raw) ? stamped(raw) : raw
}

/** v1 → v2: the `projects` object by key becomes an array of records in the same order, the key a field of each. */
function configV2(raw: unknown): unknown {
  if (!isRecord(raw)) return raw
  const { projects } = raw
  if (!isRecord(projects)) return stamped(raw)
  const records = Object.entries(projects).map(([key, entry]) => (isRecord(entry) ? { key, ...entry } : { key, repo: entry }))
  return stamped({ ...raw, projects: records })
}

/**
 * v7 → v8: what a session runs on goes into maps by provider (BTN-173). A project's `agent` becomes its `provider`, its
 * `codexModel` its `models.codex`; the shared `model` becomes `models.claude`; a project's `codexBypassSandbox` becomes
 * the shared `execution.codex`, since the sandbox does not start under the service for any project; the active account
 * of `account.json` becomes the shared `accounts.claude`.
 */
function configV8(raw: unknown, active: string): unknown {
  if (!isRecord(raw)) return raw
  const { model, ...config } = raw
  let bypass = false
  const projects = Array.isArray(config.projects)
    ? config.projects.map((entry: unknown) => {
        if (!isRecord(entry)) return entry
        const { agent, codexModel, codexBypassSandbox, ...rest } = entry
        if (codexBypassSandbox === true) bypass = true
        const models = isRecord(rest.models) ? rest.models : {}
        return {
          ...rest,
          ...(agent === undefined ? {} : { provider: agent }),
          ...(typeof codexModel === 'string' && codexModel.trim() !== '' ? { models: { ...models, codex: codexModel.trim() } } : {}),
        }
      })
    : config.projects
  const merged = (key: string, entry: Record<string, unknown>) => {
    const written = isRecord(config[key]) ? config[key] : {}
    return Object.keys(entry).length === 0 ? {} : { [key]: { ...entry, ...written } }
  }
  return {
    ...config,
    projects,
    ...merged('models', model === undefined ? {} : { claude: model }),
    ...merged('accounts', active === GLOBAL_ACCOUNT ? {} : { claude: active }),
    ...merged('execution', bypass ? { codex: 'bypass' } : {}),
  }
}

/**
 * v10 → v11: each account without a chosen transport gets `--bg`, so an API key that ran on `--bg` before the SDK came
 * stays there after the update instead of moving by `transportOf`'s default; a subscription's default is `--bg`
 * anyway. The file does not say an account's agent: only Codex's own folder is known to be no Claude one, and
 * `transportOf` ignores the field for any other agent's folder.
 */
function bgChosen(raw: Record<string, unknown>): Record<string, unknown> {
  if (!isRecord(raw.accounts)) return raw
  const accounts = Object.fromEntries(
    Object.entries(raw.accounts).map(([key, record]) => [key, key === CODEX_ACCOUNT || !isRecord(record) || isTransport(record.transport) ? record : { ...record, transport: 'bg' }]),
  )
  return { ...raw, accounts }
}

/**
 * v11 → v12: how Claude sessions run is the setting `execution.claude`, not a choice of each account (BTN-353). The
 * accounts' transports go into `transports`, which the service turns into the setting at its start, knowing which
 * folders are Claude's and which hold an API key, and then drops; a value that is no transport is dropped here.
 */
function transportsMoved(raw: Record<string, unknown>): Record<string, unknown> {
  if (!isRecord(raw.accounts)) return raw
  const transports: Record<string, unknown> = {}
  const accounts = Object.fromEntries(
    Object.entries(raw.accounts).map(([key, record]) => {
      if (!isRecord(record) || !('transport' in record)) return [key, record]
      const { transport, ...rest } = record
      if (isTransport(transport)) transports[key] = transport
      return [key, rest]
    }),
  )
  return { ...raw, accounts, ...(Object.keys(transports).length > 0 && { transports }) }
}

/** What a project without a tracker of its own and a config without a shared `tracker` ran on before v13. */
const V12_TRACKER = 'huly'

/**
 * v12 → v13: the tracker is a project's own (BTN-345). Each project entry that names none gets the one it ran on, the
 * shared `tracker` or else `huly`, the default of then; the shared key goes, so that no later default moves a project.
 * The tests read the older samples through it too.
 */
export function trackersOwned(raw: unknown): unknown {
  if (!isRecord(raw)) return raw
  const { tracker, ...config } = raw
  const ran = tracker === undefined ? V12_TRACKER : tracker
  const projects = Array.isArray(config.projects) ? config.projects.map((entry: unknown) => (isRecord(entry) && entry.tracker === undefined ? { ...entry, tracker: ran } : entry)) : config.projects
  return { ...config, projects }
}

function idsOf(raw: unknown): Record<string, string> {
  const ids: Record<string, string> = {}
  const projects = isRecord(raw) && Array.isArray(raw.projects) ? raw.projects : []
  for (const entry of projects) if (isRecord(entry) && typeof entry.key === 'string' && typeof entry.id === 'string') ids[entry.key] = entry.id
  return ids
}

/** The record with the current version as its first key. */
function stamped(raw: Record<string, unknown>): Record<string, unknown> {
  const { version: _, ...rest } = raw
  return { version: SCHEMA_VERSION, ...rest }
}

function restamped(stored: Stored): Record<string, unknown> {
  return stamped(asRecord(stored))
}

function asRecord(stored: Stored): Record<string, unknown> {
  if (!isRecord(stored.value)) throw fail('storage.damaged', { file: stored.file })
  return stored.value
}

function copyOf(each: Rewrite): string {
  return `${each.file}.v${each.from}.bak`
}

function jsonText(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`
}

function readStored(file: string): Stored | undefined {
  const text = readIfExists(file)
  if (text === undefined) return undefined
  let value: unknown
  try {
    value = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
  } catch {
    throw fail('storage.damaged', { file })
  }
  return { file, text, version: versionOf(value), value }
}

/** The launches log: v2 opens with the line `{"version":2}`, v1 has no such line. Its value is the entries. */
function readLaunchLog(file: string): Stored | undefined {
  const text = readIfExists(file)
  if (text === undefined) return undefined
  let lines: unknown[]
  try {
    lines = text
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line) => JSON.parse(line) as unknown)
  } catch {
    throw fail('storage.damaged', { file })
  }
  const headed = isVersionLine(lines[0])
  return { file, text, version: headed ? versionOf(lines[0]) : 1, value: headed ? lines.slice(1) : lines }
}

function readIfExists(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}
