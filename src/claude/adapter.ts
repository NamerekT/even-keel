import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AccountHome } from '../account/homes.js'
import type { Transport } from '../account/transport.js'
import type { AgentAdapter, SessionMcp, SessionStart } from '../agent/contract.js'
import { cliCopy, ownCopyPath, ownCopyVersion } from '../agent/copy.js'
import { latestCopyOf } from '../agent/latest.js'
import { PinnedCli } from '../agent/pinned.js'
import { cliVersionOf } from '../agent/versions.js'
import { parseUsage } from '../limits/usage.js'
import { declaredServers } from '../packages/launch.js'
import { findBinary } from '../paths.js'
import { DEFAULT_LANGUAGE } from '../settings/defaults.js'
import { warmCacheMs } from '../sessions/cache.js'
import { readSessionRecord, readTranscript, readTranscriptImage, transcriptFile } from '../sessions/history.js'
import { transcriptIds } from '../sessions/owners.js'
import { bridgeOfRecord, remoteAtStartup } from '../sessions/remote.js'
import { TranscriptTail } from '../sessions/tail.js'
import { addMarketplace, updateMarketplace, ClaudeCli, liveRecords, resolveClaudeBinary, SESSION_MODE, withSettingsEnv } from './cli.js'
import { FolderCalls } from './calls.js'
import { parseContextWindow } from './context.js'
import { sweepRefreshLeftovers } from './leftovers.js'
import { agentsFallback } from './instructions.js'
import { CLAUDE } from './name.js'
import { hasOAuthTokens, oauthTransition, otherOAuthFolders, readOAuthShape, type OAuthShape } from './oauth.js'
import { claudeBinaryIn, claudeLatest, fetchClaude } from './release.js'
import { ClaudeResets } from './resets.js'
import { SdkSessions } from './sdk/host.js'
import { ptyAvailable } from './setup-token.js'
import { SDK_KIND } from './sdk/registry.js'
import { fetchSdk, sdkModuleIn, sdkVersionOf } from './sdk/release.js'
import { trustFolder } from './trust.js'

/** The version the README's "Before you run it" names; raised after the live run of each release (`docs/releases.md`). */
const CHECKED = '2.1.356'
/** Even Keel's folder of SDK sessions in `state/` and of the SDK's copies in `state/cli/`. */
export const CLAUDE_SDK = 'claude-sdk'
const SDK_TRANSPORT: Transport = 'sdk'
/** What the page offers in the model field: `--model` takes these aliases and any full model id, which is typed in. */
const MODEL_ALIASES = ['opus', 'sonnet', 'haiku', 'opusplan', 'sonnet[1m]'] as const

/** Claude Code through the `claude` CLI: `--bg` sessions, one `CLAUDE_CONFIG_DIR` per account (`docs/sessions/agents.md`). */
export const claude: AgentAdapter = {
  title: 'Claude Code',
  checked: CHECKED,
  latest: claudeLatest,
  setup(options) {
    const { env, timeoutMs, workDir, checkedCli, latestCli, version = CHECKED, log, onCliChange, onCliFailure, onCliProgress, transport, unattended, language, onLimits, settle, claudeResets } = options
    const copy = new PinnedCli({
      dir: join(workDir, 'cli', CLAUDE),
      version,
      binary: claudeBinaryIn,
      fetch: (into, progress) => fetchClaude(version, into, progress),
      log,
      onReady: onCliChange,
      onChange: onCliProgress ?? onCliChange,
      onFailure: onCliFailure,
    })
    const latest = latestCopyOf(options, CLAUDE, { latest: claudeLatest, binary: claudeBinaryIn, fetch: fetchClaude })
    const onLatest = () => latestCli?.() === true
    const pinned = () => ownCopyPath(copy, latest, { checkedCli, latestCli }, !!env().EVEN_KEEL_CLAUDE_BIN)
    const envOf = (home: AccountHome) => claudeEnv(env(), home, pinned() !== undefined)
    const bin = () => resolveClaudeBinary(env(), pinned())
    const system = () => resolveClaudeBinary(env())
    const onMachine = () => findBinary(system(), env())
    const cli = new ClaudeCli(bin, timeoutMs, envOf, new FolderCalls(), log, settle)
    const oauthShapes = new Map<string, OAuthShape>()
    const observeOAuth = async (home: AccountHome) => {
      const current = await readOAuthShape(home.dir)
      if (current === null) return
      const previous = oauthShapes.get(home.key)
      oauthShapes.set(home.key, current)
      const others = otherOAuthFolders(oauthShapes, home.key, current)
      let version: string | null = null
      let pids: number[] | null = null
      if (previous !== undefined && hasOAuthTokens(previous) && !hasOAuthTokens(current)) {
        const [cliVersion, livePids] = await Promise.all([
          cli.version(envOf(home)).then(cliVersionOf, () => null),
          liveRecords(home).then((records) => records.map((record) => record.pid).sort((a, b) => a - b), () => null),
        ])
        version = cliVersion
        pids = livePids
      }
      const line = oauthTransition(previous, current, { key: home.key, version, pids, others })
      if (line !== null) log(line)
    }
    const projects = (home: AccountHome) => join(home.dir, 'projects')
    const remoteAt = async (home: AccountHome) => remoteAtStartup(await readText(join(home.dir, 'settings.json')))
    const sdkVersion = sdkVersionOf(version)
    const sdkCopy =
      sdkVersion === null
        ? undefined
        : new PinnedCli({
            dir: join(workDir, 'cli', CLAUDE_SDK),
            version: sdkVersion,
            binary: sdkModuleIn,
            fetch: (into, progress) => fetchSdk(sdkVersion, into, progress),
            log,
            onReady: onCliChange,
            onChange: onCliProgress ?? onCliChange,
            onFailure: onCliFailure,
          })
    const ownVersion = () => ownCopyVersion(copy, latest, { checkedCli, latestCli }, !!env().EVEN_KEEL_CLAUDE_BIN, version)
    const runningVersion = async () => ownVersion() ?? cli.version(env()).then(cliVersionOf, () => null)
    const resets = new ClaudeResets({ timeoutMs, log, enabled: () => claudeResets?.() === true, version: runningVersion })
    const sdk = new SdkSessions({
      dir: join(workDir, CLAUDE_SDK),
      module: () => sdkCopy?.path(),
      bin,
      version: runningVersion,
      envOf,
      remote: remoteAt,
      unattended: () => unattended?.() ?? true,
      language: () => language?.() ?? DEFAULT_LANGUAGE,
      onLimits,
      log,
    })
    /** The SDK talks the protocol of its own CLI version, so a session goes through it only on Even Keel's copy of that version. */
    const viaSdk = (home: AccountHome) => {
      if ((transport?.(home) ?? null) !== SDK_TRANSPORT || pinned() === undefined || onLatest()) return false
      if (sdk.ready()) return true
      log(`sessions: the SDK ${sdkVersion ?? '(none for this CLI)'} is not downloaded yet, ${home.key} starts on --bg`)
      return false
    }
    return {
      updateMarketplace: (home, marketplace, timeout) => updateMarketplace(envOf(home), marketplace, timeout, bin()),
      addMarketplace: (home, dir, timeout) => addMarketplace(envOf(home), dir, timeout, bin()),
      cli: cliCopy(copy, { checkedCli, latestCli }, version, onMachine, () => !!env().EVEN_KEEL_CLAUDE_BIN, 340 * 1_000_000, sdkCopy, latest),
      mode: SESSION_MODE,
      env: envOf,
      launch: async (home, given) => {
        const start = withSettingsEnv(given)
        if (viaSdk(home)) return sdk.launch(home, start)
        if (start.trustedRepo !== undefined) trustFolder(envOf(home).CLAUDE_CONFIG_DIR === undefined ? join(homedir(), '.claude.json') : join(home.dir, '.claude.json'), start.trustedRepo)
        const { name, cwd, prompt, model, settings, plugins, effort, autoTitle } = start
        const mcp = declared(start)
        return (await cli.launch(home, name, cwd, prompt, model, { settings, mcp, plugins, effort, autoTitle, instructions: agentsFallback(cwd) })).sessionId
      },
      resume: async (home, { agentId, sessionId }, given) => {
        const start = withSettingsEnv(given)
        if (await sdk.knows(sessionId)) return sdk.resume(home, sessionId, start)
        if (start.trustedRepo !== undefined) trustFolder(envOf(home).CLAUDE_CONFIG_DIR === undefined ? join(homedir(), '.claude.json') : join(home.dir, '.claude.json'), start.trustedRepo)
        const { name, cwd, prompt, model, settings, plugins, effort, autoTitle } = start
        const mcp = declared(start)
        return (await cli.resume(home, agentId, sessionId, name, cwd, prompt, model, { settings, mcp, plugins, effort, autoTitle, instructions: agentsFallback(cwd) })).sessionId
      },
      reply: async (home, { sessionId }, start) => ((await sdk.knows(sessionId)) ? sdk.reply(home, sessionId, start.prompt) : null),
      typeIn: async (home, { agentId, sessionId }, prompt) => !(await sdk.knows(sessionId)) && cli.typeIn(home, agentId, prompt),
      change: async (home, { sessionId }, change) => ((await sdk.knows(sessionId)) ? sdk.change(home, sessionId, change) : null),
      stop: async (home, { agentId, sessionId }) => ((await sdk.knows(sessionId)) ? sdk.stop(sessionId) : cli.stop(home, agentId, sessionId)),
      sessions: async (home) => {
        const [viaSdkNow, viaBg] = await Promise.all([sdk.sessions(home), cli.agents(home)])
        const known = new Set(viaSdkNow.map((agent) => agent.sessionId))
        return [...viaSdkNow, ...viaBg.filter((agent) => !known.has(agent.sessionId))]
      },
      tail: (home, agent) => new TranscriptTail(projects(home), agent),
      record: (home, sessionId) => readSessionRecord(projects(home), sessionId),
      feed: (home, sessionId, after, _mail, extras) => readTranscript(projects(home), sessionId, after, extras),
      feedFile: (home, sessionId) => transcriptFile(projects(home), sessionId),
      image: (home, sessionId, tool, index) => readTranscriptImage(projects(home), sessionId, tool, index),
      transcripts: (home) => transcriptIds(projects(home)),
      authStatus: async (home) => {
        const swept = await sweepRefreshLeftovers(home.dir, Date.now())
        if (swept > 0) log(`account: removed ${swept} abandoned .oauth_refresh.lock.owner.tmp.* files in ${home.key}`)
        await observeOAuth(home)
        return cli.authStatus(home)
      },
      login: (home, _method, onLocalLink) => cli.authLogin(home, onLocalLink),
      ...(ptyAvailable() && { issueToken: (home, events, onLocalLink) => cli.setupToken(home, events, onLocalLink) }),
      logout: (home) => cli.authLogout(home),
      installed: () => findBinary(bin(), env()),
      version: () => cli.version(env()),
      system: { installed: onMachine, version: () => cli.version(env(), system()) },
      usage: async (home, at) => {
        const answer = parseUsage(await cli.usage(home, workDir), at)
        const banked = answer.kind === 'limits' ? await resets.read(home, at) : undefined
        return answer.kind === 'limits' && banked !== undefined ? { ...answer, limits: { ...answer.limits, resets: banked } } : answer
      },
      models: async () => ({ models: [...MODEL_ALIASES], complete: false }),
      contextWindow: async (home, model, settings) => parseContextWindow(await cli.context(home, workDir, model, settings)),
      windowStamp: async (home) => {
        const binary = bin()
        const changed = (file: string) => stat(file).then((info) => info.mtimeMs, () => null)
        return JSON.stringify([binary, await changed(binary), await changed(join(home.dir, 'settings.json'))])
      },
      stopDaemon: (home) => cli.stopDaemon(home),
      pinned: ownVersion,
      daemonVersion: (home) => cli.daemonVersion(home),
      write: (home, turn) => cli.write(home, turn),
      warm: async (home, { sessionId }, start) => {
        if (await sdk.knows(sessionId)) return sdk.warm(home, sessionId, start)
        const { cwd, prompt, model, settings, mcp, plugins, effort } = start
        return cli.warm(home, sessionId, cwd, prompt, model, { settings, mcp, plugins, effort, instructions: agentsFallback(cwd) })
      },
      warmsOnTool: true,
      // The lifetime the transcript last wrote (`cacheTtl`, a subscription's overage); before any write an hour on a subscription, five minutes on a key.
      warmMs: (cache, apiKey) => warmCacheMs(cache?.ttl ?? (apiKey ? null : '1h')),
      liveRecords,
      remote: {
        enabled: remoteAt,
        bridge: async (home, agent) => {
          if (agent.kind === SDK_KIND) return sdk.bridge(agent.sessionId)
          return agent.pid === undefined ? null : bridgeOfRecord(await readText(join(home.dir, 'sessions', `${agent.pid}.json`)), agent.sessionId)
        },
      },
    }
  },
}

/**
 * The servers of a `--bg` session, whose set changes behind the gateway while it lives (BTN-2319). Not the keep-warm
 * fork's: it takes the plain set, since the servers that are off give no tools and its streams would be taken for the session's.
 */
function declared({ name, mcp, spare }: SessionStart): SessionMcp[] | undefined {
  return mcp === undefined || spare === undefined ? mcp : declaredServers(name, mcp, spare)
}

/**
 * A session of a folder other than the global one finds it through `CLAUDE_CONFIG_DIR`. One on the checked copy
 * (`pinned`) must not update the user's own install: the daemon it starts keeps the variable for its sessions.
 */
export function claudeEnv(base: NodeJS.ProcessEnv, home: AccountHome, pinned = false): NodeJS.ProcessEnv {
  return { ...base, ...(home.global ? {} : { CLAUDE_CONFIG_DIR: home.dir }), ...(pinned ? { DISABLE_AUTOUPDATER: '1' } : {}) }
}

async function readText(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf8')
  } catch {
    return undefined
  }
}
