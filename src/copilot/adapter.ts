import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { GithubUsers } from '../account/github-user.js'
import type { AccountHome } from '../account/homes.js'
import type { AgentAdapter } from '../agent/contract.js'
import { cliCopy, ownCopyPath, ownCopyVersion } from '../agent/copy.js'
import { latestCopyOf } from '../agent/latest.js'
import { isMuslLinux, npmLatest } from '../agent/npm.js'
import { PinnedCli } from '../agent/pinned.js'
import { TurnRegistry } from '../codex/turns.js'
import { askCopilot, askCopilotToken } from '../limits/copilot.js'
import { notice } from '../notice/notice.js'
import { findBinary } from '../paths.js'
import { warmCacheMs } from '../sessions/cache.js'
import { summaryFeed } from '../sessions/took.js'
import { CopilotCli, resolveCopilotBinary, SESSION_MODE } from './cli.js'
import { copilotEnv, eventsFile, tokenOf } from './home.js'
import { COPILOT } from './name.js'
import { machineToken } from './machine.js'
import { readCopilotModels } from './models.js'
import { packageInUse, packagesEnv } from './packages.js'
import { copilotBinaryIn, copilotPackage, fetchCopilot } from './release.js'
import { CopilotTail } from './tail.js'
import { CopilotFold, foldEvents } from './transcript.js'
import { withTurnError } from './errors.js'
import { HISTORY_FEED, readCopilotFeed, readCopilotRecord, readCopilotSubagents } from './history.js'
/** The version the README's "Before you run it" names; raised after the live run of each release (`docs/releases.md`). */
const CHECKED = '1.0.128'

/**
 * GitHub Copilot CLI through `copilot -p … --output-format json`: a turn is a detached process, as Codex's is; a session
 * lives between turns in Even Keel's registry and the account folder's `session-state/<id>/events.jsonl`
 * (`docs/sessions/copilot.md`). The account is a `COPILOT_HOME` with a GitHub token, or none for the CLI's own sign-in. Only a
 * token's monthly allowance or a confirmed `gh-cli` fallback can be read. Sessions run on Even Keel's own copy of the checked
 * version, the platform's npm package, as Codex's do (BTN-347).
 */
export const copilot: AgentAdapter = {
  title: 'GitHub Copilot',
  checked: CHECKED,
  latest: () => npmLatest('@github/copilot'),
  setup(options) {
    const { env, timeoutMs, workDir, checkedCli, latestCli, version = CHECKED, log, onCliChange, onCliFailure, onCliProgress } = options
    const supported = copilotPackage(process.platform, process.arch, isMuslLinux()) !== null
    const copy =
      !supported
        ? undefined
        : new PinnedCli({
            dir: join(workDir, 'cli', COPILOT),
            version,
            binary: (folder) => copilotBinaryIn(folder),
            fetch: (into, progress) => fetchCopilot(version, into, progress),
            log,
            onReady: onCliChange,
            onChange: onCliProgress ?? onCliChange,
            onFailure: onCliFailure,
            keep: packageInUse,
          })
    const latest = supported
      ? latestCopyOf(options, COPILOT, { latest: () => npmLatest('@github/copilot'), binary: (folder) => copilotBinaryIn(folder), fetch: fetchCopilot, keep: packageInUse })
      : undefined
    const own = () => ownCopyPath(copy, latest, { checkedCli, latestCli }, !!env().EVEN_KEEL_COPILOT_BIN)
    const bin = () => resolveCopilotBinary(env(), own())
    const base = () => packagesEnv(env(), own())
    const envOf = (home: AccountHome) => copilotEnv(base(), home.dir)
    const system = () => resolveCopilotBinary(env())
    const onMachine = () => findBinary(system(), env())
    const registry = new TurnRegistry(join(workDir, COPILOT))
    const cli = new CopilotCli(bin, timeoutMs, envOf, registry, new GithubUsers({ timeoutMs }))
    return {
      cli: cliCopy(copy, { checkedCli, latestCli }, version, onMachine, () => !!env().EVEN_KEEL_COPILOT_BIN, 155 * 1_000_000, undefined, latest),
      mode: SESSION_MODE,
      env: envOf,
      launch: (home, start) => cli.launch(home, start),
      resume: (home, { sessionId }, start) => cli.resume(home, sessionId, start),
      stop: (_home, { sessionId }) => cli.stop(sessionId),
      unstop: (_home, { sessionId }) => registry.unstop(sessionId),
      sessions: (home) => cli.sessions(home),
      tail: (home, agent) => new CopilotTail(home.dir, agent, (id) => cli.error(home, id)),
      record: async (home, sessionId) => {
        const folded = await readCopilotRecord(home.dir, sessionId)
        const error = await cli.error(home, sessionId)
        if (folded === undefined && error === undefined) return undefined
        const summary = withTurnError(folded ?? new CopilotFold(HISTORY_FEED).summary(), error, HISTORY_FEED)
        return {
          sessionId,
          startedAt: summary.firstActivityAt,
          lastActivityAt: summary.lastActivityAt,
          model: summary.model,
          effort: summary.effort ?? null,
          contextTokens: summary.contextTokens,
          contextWindow: summary.contextWindow,
          tokens: summary.tokens,
          stage: summary.stage,
          feed: summary.feed,
          workdir: summary.workdir,
          branch: summary.gitBranch,
          apiError: summary.apiError?.text ?? null,
          ...(summary.apiError?.notice === undefined ? {} : { apiErrorNotice: summary.apiError.notice }),
          account: null,
        }
      },
      feed: async (home, sessionId, after, mail, extras) => {
        const results = extras?.results === true
        const folded = await readCopilotFeed(home.dir, sessionId, mail, results)
        const error = await cli.error(home, sessionId)
        if (folded === undefined && error === undefined) return undefined
        const summary = withTurnError(folded ?? foldEvents('', Infinity, true, mail, { results }), error, Infinity)
        const feed = summaryFeed(summary, after)
        return extras?.subagents === true ? { ...feed, subagents: folded === undefined ? [] : await readCopilotSubagents(home.dir, sessionId, results) } : feed
      },
      feedFile: async (home, sessionId) => eventsFile(home.dir, sessionId),
      transcripts: async (home) => [...new Set([...(await sessionIds(home.dir)), ...(await registry.list(home.key)).map((entry) => entry.sessionId)])],
      authStatus: (home) => cli.authStatus(home),
      terminalLogin: (home) => cli.terminalLogin(home),
      login: (home) => cli.login(home),
      logout: (home) => cli.logout(home),
      installed: () => findBinary(bin(), env()),
      pinned: () => ownCopyVersion(copy, latest, { checkedCli, latestCli }, !!env().EVEN_KEEL_COPILOT_BIN, version),
      // As a session runs: without it a binary answers with the newer version it updated itself to.
      version: () => cli.version({ ...base(), COPILOT_AUTO_UPDATE: 'false' }),
      system: { installed: onMachine, version: () => cli.version({ ...env(), COPILOT_AUTO_UPDATE: 'false' }, system()) },
      keyUsage: true,
      // A call without `cacheExpiresAt` (`mai-code-1.1-flash`) is taken for GPT's half hour.
      warmMs: (cache) => warmCacheMs(cache?.ttl ?? '30m'),
      models: (home) => readCopilotModels({ bin: bin(), env: envOf(home), cwd: home.dir, home: home.dir, timeoutMs }),
      usage: async (home, at) => {
        const token = tokenOf(home.dir)
        if (token !== null) return askCopilotToken(token, at, timeoutMs)
        const machine = await machineToken(bin(), envOf(home), home.dir, timeoutMs)
        return machine === null ? { kind: 'missing', reason: notice('usage.copilotMachine', {}) } : askCopilot(machine, at, timeoutMs)
      },
    }
  },
}

/** The sessions whose transcript the folder holds: `session-state/<id>/` with an `events.jsonl` in it. */
async function sessionIds(dir: string): Promise<string[]> {
  const root = join(dir, 'session-state')
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  const ids = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.')).map((entry) => entry.name)
  const held = await Promise.all(ids.map((id) => readdir(join(root, id)).then((names) => names.includes('events.jsonl'), () => false)))
  return ids.filter((_, index) => held[index])
}
