export type RemoteOff = 'starting' | 'disabled' | 'no-bridge' | 'lost' | 'api-key' | 'long-token'

export interface RemoteLink {
  url: string | null
  off: RemoteOff | null
}

export interface RemoteFacts {
  bridge: string | null
  transcriptUrl: string | null
  lost: boolean
  /** `null` — the session's agent has no Remote Control at all (Codex): no link and no note. */
  enabled: boolean | null
  /** Remote Control needs a claude.ai sign-in: a session on an API key never has it (BTN-136). */
  apiKey: boolean
  /** A long token of `claude setup-token` is inference-only: Remote Control is refused on it (BTN-1005). */
  longToken?: boolean
  startedAt: number
  now: number
}

/** Whether the user can open this session through Remote Control, now or in a few seconds. */
export function reachedByRemote(session: { remoteUrl: string | null; remoteOff: RemoteOff | null }): boolean {
  return session.remoteUrl !== null || session.remoteOff === 'starting'
}

const REMOTE_BASE = 'https://claude.ai/code/'
const STARTUP_GRACE_MS = 30_000

export function remoteUrlOf(bridgeSessionId: string): string {
  return REMOTE_BASE + bridgeSessionId.replace(/^cse_/, 'session_')
}

export function bridgeOfRecord(raw: string | undefined, sessionId: string): string | null {
  const record = parseObject(raw)
  if (record?.sessionId !== sessionId) return null
  return typeof record.bridgeSessionId === 'string' && record.bridgeSessionId !== '' ? record.bridgeSessionId : null
}

/** The `settings.json` key that starts Remote Control with every session of the folder. */
export const REMOTE_AT_STARTUP = 'remoteControlAtStartup'

export function remoteAtStartup(rawSettings: string | undefined): boolean {
  return parseObject(rawSettings)?.[REMOTE_AT_STARTUP] === true
}

export function remoteLink(facts: RemoteFacts): RemoteLink {
  if (facts.enabled === null) return { url: null, off: null }
  if (facts.apiKey) return { url: null, off: 'api-key' }
  if (facts.longToken === true) return { url: null, off: 'long-token' }
  if (facts.lost) return { url: null, off: 'lost' }
  const url = facts.bridge !== null ? remoteUrlOf(facts.bridge) : facts.transcriptUrl
  if (url !== null) return { url, off: null }
  if (!facts.enabled) return { url: null, off: 'disabled' }
  if (facts.now - facts.startedAt < STARTUP_GRACE_MS) return { url: null, off: 'starting' }
  return { url: null, off: 'no-bridge' }
}

function parseObject(raw: string | undefined): Record<string, unknown> | undefined {
  if (raw === undefined) return undefined
  try {
    const value: unknown = JSON.parse(raw)
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}
