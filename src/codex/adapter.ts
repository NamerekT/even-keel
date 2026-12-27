import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AccountHome } from '../account/homes.js'
import type { AgentAdapter, AgentOptions } from '../agent/contract.js'
import type { RateLimits } from '../limits/model.js'
import { cliCopy, ownCopyPath, ownCopyVersion } from '../agent/copy.js'
import { latestCopyOf } from '../agent/latest.js'
import { npmLatest } from '../agent/npm.js'
import { runWithInput } from '../agent/oneturn.js'
import { PinnedCli } from '../agent/pinned.js'
import { inContainer } from '../container.js'
import { findBinary } from '../paths.js'
import { warmCacheMs } from '../sessions/cache.js'
import { summaryFeed } from '../sessions/took.js'
import { appServer } from './appserver.js'
import { CodexCli, modelListOf, parseWriteAnswer, resolveCodexBinary, SESSION_MODE, writeArgs } from './cli.js'
import { CODEX } from './name.js'
import { CodexPlugins } from './plugins.js'
import { codexBinaryIn, codexTarget, fetchCodex, CODEX_PACKAGE } from './release.js'
import { CODEX_TTL, sessionLimitsOf } from './rollout.js'
import { rolloutFile, rolloutFiles } from './rolloutFiles.js'
import { foldRollout, readRolloutImage } from './rolloutReads.js'
import { RolloutTail } from './tail.js'
import { TurnRegistry } from './turns.js'
import { chatGptAccountOf, CodexUsage } from './usage.js'
import { CODEX_CHECKED as CHECKED } from './version.js'

/**
 * For an app-server call that needs none. A start with plugins clones every one the folder's `config.toml` names, the
 * disabled ones too, and a short call is killed mid-clone: each left a partial copy behind (0.179.0, BTN-2489).
 */
const NO_PLUGINS = ['-c', 'features.plugins=false']

/**
 * Codex CLI through `codex exec --json`: a turn is a detached process, a session lives between turns in Even Keel's
 * registry and its rollout (`docs/sessions/codex.md`). The account is the folder `CODEX_HOME` points at.
 */
export const codex: AgentAdapter = {
  title: 'Codex',
  checked: CHECKED,
  latest: () => npmLatest(CODEX_PACKAGE),
  setup(options) {
    const { env, timeoutMs, workDir, checkedCli, latestCli, version = CHECKED, log, onCliChange, onCliFailure, onCliProgress, onLimits } = options
    const target = codexTarget(process.platform, process.arch)
    const copy =
      target === null
        ? undefined
        : new PinnedCli({
            dir: join(workDir, 'cli', CODEX),
            version,
            binary: (folder) => codexBinaryIn(folder, target),
            fetch: (into, progress) => fetchCodex(version, into, progress),
            log,
            onReady: onCliChange,
            onChange: onCliProgress ?? onCliChange,
            onFailure: onCliFailure,
          })
    const envOf = (home: AccountHome) => codexEnv(env(), home)
    const latest = target === null ? undefined : latestCopyOf(options, CODEX, { latest: () => npmLatest(CODEX_PACKAGE), binary: (folder) => codexBinaryIn(folder, target), fetch: fetchCodex })
    const bin = () => resolveCodexBinary(env(), ownCopyPath(copy, latest, { checkedCli, latestCli }, !!env().EVEN_KEEL_CODEX_BIN))
    const system = () => resolveCodexBinary(env())
    const onMachine = () => findBinary(system(), env())
    const registry = new TurnRegistry(join(workDir, 'codex'))
    const cli = new CodexCli(bin, timeoutMs, envOf, registry, new CodexPlugins(bin, envOf, log), inContainer)
    const usage = new CodexUsage({
      timeoutMs,
      sessions: (home) => cli.sessions(home),
      refresh: (home) => appServer(bin(), NO_PLUGINS, workDir, envOf(home), [['account/read', { refreshToken: true }]]),
    })
    return {
      cli: cliCopy(copy, { checkedCli, latestCli }, version, onMachine, () => !!env().EVEN_KEEL_CODEX_BIN, 180 * 1_000_000, undefined, latest),
      mode: SESSION_MODE,
      // GPT-5.6 and later keep a cache 30 minutes at least; the rollout does not say.
      warmMs: () => warmCacheMs(CODEX_TTL),
      warm: (home, { sessionId }, start) => cli.warm(home, sessionId, start),
      env: envOf,
      launch: (home, start) => usage.session(home, () => cli.launch(home, start)),
      resume: (home, { sessionId }, start) => usage.session(home, () => cli.resume(home, sessionId, start)),
      stop: (_home, { sessionId }) => cli.stop(sessionId),
      unstop: (_home, { sessionId }) => registry.unstop(sessionId),
      sessions: (home) => cli.sessions(home),
      tail: (home, agent) =>
        new RolloutTail(home.dir, agent, onLimits && ((limits) => void tellLimits(home, limits, onLimits).catch((error: unknown) => log(`codex: the limits of a session of ${home.key} were not told: ${String(error)}`)))),
      record: async (home, sessionId) => {
        const summary = await foldRollout(home.dir, sessionId, 'record')
        if (summary === undefined) return undefined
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
          account: null,
        }
      },
      feed: async (home, sessionId, after, _mail, extras) => {
        const summary = await foldRollout(home.dir, sessionId, extras?.results === true ? 'feed+results' : 'feed')
        // Codex writes no subagents into a session's rollout: `subagents` stays absent, which the logbook says.
        return summary === undefined ? undefined : summaryFeed(summary, after)
      },
      feedFile: (home, sessionId) => rolloutFile(home.dir, sessionId),
      image: (home, sessionId, tool, index) => readRolloutImage(home.dir, sessionId, tool, index),
      transcripts: async (home) => (await rolloutFiles(home.dir)).map((rollout) => rollout.id),
      authStatus: (home) => cli.authStatus(home),
      login: (home) => cli.login(home),
      logout: (home) => cli.logout(home),
      installed: () => findBinary(bin(), env()),
      pinned: () => ownCopyVersion(copy, latest, { checkedCli, latestCli }, !!env().EVEN_KEEL_CODEX_BIN, version),
      version: () => cli.version(env()),
      system: { installed: onMachine, version: () => cli.version(env(), system()) },
      usage: (home, at) => usage.read(home, at),
      write: async (home, { cwd, prompt, model, timeoutMs }) => {
        const started = Date.now()
        const stdout = await runWithInput(bin(), writeArgs(model), prompt, { cwd, env: envOf(home), timeoutMs })
        return parseWriteAnswer(stdout, model, Date.now() - started)
      },
      models: async (home) => {
        const [[answer], account] = await Promise.all([appServer(bin(), NO_PLUGINS, workDir, envOf(home), [['model/list', {}]]), chatGptAccountOf(home)])
        return modelListOf(answer, account !== null)
      },
    }
  },
}

/** A live session's rollout limits, under the folder's ChatGPT pool, as of the rollout line that told them (BTN-1320). */
async function tellLimits(home: AccountHome, limits: RateLimits, onLimits: NonNullable<AgentOptions['onLimits']>): Promise<void> {
  const reported = sessionLimitsOf(limits, await chatGptAccountOf(home))
  if (reported !== undefined) onLimits(home.key, reported, limits.updatedAt)
}

/**
 * The folder of a Codex account other than the default `~/.codex` is reached through `CODEX_HOME`. By `EVEN_KEEL_AGENT`
 * the agent-bridge package's hooks know whose session they serve (BTN-2185).
 */
export function codexEnv(base: NodeJS.ProcessEnv, home: AccountHome): NodeJS.ProcessEnv {
  const env = { ...base, EVEN_KEEL_AGENT: CODEX }
  return home.dir === join(homedir(), '.codex') ? env : { ...env, CODEX_HOME: home.dir }
}
