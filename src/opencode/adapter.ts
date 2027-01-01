import { join } from 'node:path'
import { GithubUsers } from '../account/github-user.js'
import type { AccountHome } from '../account/homes.js'
import type { AgentAdapter } from '../agent/contract.js'
import { cliCopy, ownCopyPath, ownCopyVersion } from '../agent/copy.js'
import { latestCopyOf } from '../agent/latest.js'
import { isMuslLinux, npmLatest } from '../agent/npm.js'
import { PinnedCli } from '../agent/pinned.js'
import { TurnRegistry } from '../codex/turns.js'
import { findBinary } from '../paths.js'
import { warmCacheMs } from '../sessions/cache.js'
import { summaryFeed } from '../sessions/took.js'
import { OpenCodeCli, resolveOpenCodeBinary, SESSION_MODE } from './cli.js'
import type { SubagentFeed } from '../sessions/transcript.js'
import { sessionImage, sessionList, sessionRows, subagentRows } from './db.js'
import { commandEnv, openCodeEnv, readAuth, signInMethod } from './home.js'
import { OPENCODE } from './name.js'
import { PreviousCopy } from './previous.js'
import { fetchOpenCode, OPENCODE_PACKAGE, openCodeBinaryIn, openCodePackage } from './release.js'
import { OpenCodeTail } from './tail.js'
import { foldSession } from './transcript.js'
import { openCodeLimitsHidden, openCodeUsage } from './usage.js'
import { compactionPoint, modelTitle, readCatalogue } from './window.js'
import { filterChatGptModels } from './models.js'

const HISTORY_FEED = 5_000
/** The version the README's "Before you run it" names; raised after the live run of each release (`docs/releases.md`). */
const CHECKED = '2.6.7'
/** The platform's package of 2.6.7, 126–131 MB. */
const DOWNLOAD_BYTES = 130 * 1_000_000

/**
 * OpenCode through `opencode run --format json`: a turn is a detached process, as Codex's is; a session lives between
 * turns in Even Keel's registry and the account's `opencode.db` (`docs/sessions/opencode.md`). The account is a folder of the
 * four XDG folders. Its limits are its sign-in's, asked of ChatGPT or GitHub (`openCodeUsage`). Sessions run on Even
 * Keel's own copy of the checked version, the platform's npm package, as Codex's do (BTN-347); those begun on 1.x finish
 * on the copy of 1.x (BTN-2329).
 */
export const opencode: AgentAdapter = {
  title: 'OpenCode',
  checked: CHECKED,
  // The platform packages are published with the same version as the package that lists them.
  latest: () => npmLatest(OPENCODE_PACKAGE),
  setup(options) {
    const { env, timeoutMs, workDir, checkedCli, latestCli, version = CHECKED, log, onCliChange, onCliFailure, onCliProgress } = options
    const supported = openCodePackage(process.platform, process.arch, isMuslLinux()) !== null
    const registry = new TurnRegistry(join(workDir, OPENCODE))
    const previous = new PreviousCopy([OPENCODE, `${OPENCODE}-latest`].map((folder) => join(workDir, 'cli', folder)), registry)
    const keep = (folder: string) => previous.keeps(folder)
    const copy =
      !supported
        ? undefined
        : new PinnedCli({
            dir: join(workDir, 'cli', OPENCODE),
            version,
            binary: (folder) => openCodeBinaryIn(folder),
            fetch: (into, progress) => fetchOpenCode(version, into, progress),
            log,
            onReady: onCliChange,
            onChange: onCliProgress ?? onCliChange,
            onFailure: onCliFailure,
            keep,
          })
    const envOf = (home: AccountHome) => openCodeEnv(env(), home.dir)
    const latest = supported ? latestCopyOf(options, OPENCODE, { latest: () => npmLatest(OPENCODE_PACKAGE), binary: (folder) => openCodeBinaryIn(folder), fetch: fetchOpenCode, keep }) : undefined
    const bin = () => resolveOpenCodeBinary(env(), ownCopyPath(copy, latest, { checkedCli, latestCli }, !!env().EVEN_KEEL_OPENCODE_BIN))
    const system = () => resolveOpenCodeBinary(env())
    const onMachine = () => findBinary(system(), env())
    const cli = new OpenCodeCli(bin, timeoutMs, envOf, registry, new GithubUsers({ timeoutMs }), undefined, () => (env().EVEN_KEEL_OPENCODE_BIN ? undefined : previous.path()))
    return {
      cli: cliCopy(copy, { checkedCli, latestCli }, version, onMachine, () => !!env().EVEN_KEEL_OPENCODE_BIN, DOWNLOAD_BYTES, undefined, latest),
      mode: SESSION_MODE,
      env: envOf,
      commandEnv: (home) => commandEnv(env(), home.dir),
      launch: (home, start) => cli.launch(home, start),
      resume: (home, { sessionId }, start) => cli.resume(home, sessionId, start),
      stop: (_home, { sessionId }) => cli.stop(sessionId),
      unstop: (_home, { sessionId }) => registry.unstop(sessionId),
      sessions: (home) => cli.sessions(home),
      tail: (home, agent) => new OpenCodeTail(home.dir, agent, (sessionId) => cli.turnErrors(sessionId)),
      record: async (home, sessionId) => {
        const rows = await sessionRows(home.dir, sessionId)
        if (rows === undefined) return undefined
        const summary = foldSession(rows.messages, rows.parts, HISTORY_FEED, false, await cli.turnErrors(sessionId))
        const title = summary.model === null ? null : await modelTitle(home.dir, summary.model)
        return {
          sessionId,
          startedAt: summary.firstActivityAt,
          lastActivityAt: summary.lastActivityAt,
          model: summary.model,
          ...(title === null ? {} : { modelTitle: title }),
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
      feed: async (home, sessionId, after, _mail, extras) => {
        const results = extras?.results === true
        const rows = await sessionRows(home.dir, sessionId, results)
        if (rows === undefined) return undefined
        const summary = foldSession(rows.messages, rows.parts, Infinity, true, await cli.turnErrors(sessionId), results)
        if (extras?.subagents !== true) return summaryFeed(summary, after)
        const subagents = (await subagentRows(home.dir, sessionId, results)).map((child): SubagentFeed => ({
          id: child.id,
          ...(child.title === '' ? {} : { description: child.title }),
          ...(child.call === undefined ? {} : { call: child.call }),
          lines: foldSession(child.rows.messages, child.rows.parts, Infinity, true, [], results).feed,
        }))
        return { ...summaryFeed(summary, after), subagents }
      },
      transcripts: async (home) => (await sessionList(home.dir)).map((session) => session.id),
      image: (home, sessionId, tool, index) => sessionImage(home.dir, sessionId, tool, index),
      usage: (home, at) => openCodeUsage(readAuth(home.dir), at, timeoutMs),
      limitsHidden: (home) => openCodeLimitsHidden(readAuth(home.dir)),
      authStatus: (home) => cli.authStatus(home),
      login: (home, method) => cli.login(home, method),
      signInMethod: (home) => signInMethod(readAuth(home.dir)),
      logout: (home) => cli.logout(home),
      undoLogin: (home) => cli.undoLogin(home),
      replaceKey: (home, key) => cli.replaceKey(home, key),
      installed: () => findBinary(bin(), env()),
      pinned: () => ownCopyVersion(copy, latest, { checkedCli, latestCli }, !!env().EVEN_KEEL_OPENCODE_BIN, version),
      version: () => cli.version(env()),
      system: { installed: onMachine, version: () => cli.version(env(), system()) },
      write: (home, turn) => cli.write(home, turn),
      turns: { hold: () => cli.hold(), busy: () => cli.busy() },
      // The fold names the lifetime by the last call's model; an unknown one keeps the hour, which DeepSeek outlives.
      warmMs: (cache) => warmCacheMs(cache?.ttl ?? '1h'),
      // `run -m` takes nothing but `<provider>/<model>` of a provider the account is signed in to; an empty list says nothing.
      models: async (home) => {
        const models = await cli.models(home)
        return { models: await filterChatGptModels(models, readAuth(home.dir), timeoutMs, line => log(`${line} (${home.key})`)), complete: models.length > 0 }
      },
      contextWindow: async (home, model) => windowOf(await readCatalogue(home.dir), model),
      // A record with no major is a session of 1.x.
      compactionPoint: async (home, sessionId, model) =>
        compactionPoint(await readCatalogue(home.dir), model, (await registry.get(sessionId))?.major ?? 1),
    }
  },
}

/**
 * The context window of `<provider>/<model>` in OpenCode's copy of the models.dev catalogue (`<cache>/opencode/models.json`,
 * `{ <provider>: { models: { <model>: { limit: { context } } } } }`); `null` when the catalogue has no such model.
 */
export function windowOf(catalogue: string, model: string): number | null {
  const slash = model.indexOf('/')
  if (slash <= 0) return null
  try {
    const context: unknown = JSON.parse(catalogue)?.[model.slice(0, slash)]?.models?.[model.slice(slash + 1)]?.limit?.context
    return typeof context === 'number' && context > 0 ? context : null
  } catch {
    return null
  }
}
