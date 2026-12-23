import { CODEX } from '../codex/name.js'
import { COPILOT } from '../copilot/name.js'
import { keyVendor } from '../opencode/home.js'
import { OPENCODE } from '../opencode/name.js'
import type { CredentialTimes } from './model.js'

const CLAUDE_API = 'https://api.anthropic.com'
const OPENAI_API = 'https://api.openai.com'
const OPENCODE_API = 'https://opencode.ai'
const GITHUB_API = 'https://api.github.com'
const OPENROUTER_API = 'https://openrouter.ai'

/**
 * The API the agent's sign-in renews its tokens against: account calls wait until it answers (EKR-15). An OpenCode
 * folder on an OpenRouter key, `key`, talks only to OpenRouter (BTN-843).
 */
export function providerUrl(agent: string, key: string | null = null): string {
  if (agent === OPENCODE) return key !== null && keyVendor(key) === 'openrouter' ? OPENROUTER_API : OPENCODE_API
  if (agent === COPILOT) return GITHUB_API
  return agent === CODEX ? OPENAI_API : CLAUDE_API
}

/** Any HTTP answer, an error status too, means the network is up. */
export async function answers(url: string, timeoutMs: number): Promise<boolean> {
  try {
    await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(timeoutMs) })
    return true
  } catch {
    return false
  }
}

export interface ReachabilityOptions {
  probe: (url: string) => Promise<boolean>
  ttlMs: number
  now: () => number
  /** A provider stopped or started answering; that it answers at first is not a change. */
  onChange: (url: string, up: boolean) => void
}

interface Known {
  up: boolean
  at: number
  asking?: Promise<boolean>
}

/**
 * Whether a provider answers, probed at most once per `ttlMs`. After a reboot the service starts before the network,
 * and a CLI call that renews an account's single-use token then may lose the renewal and sign the account out.
 */
export class Reachability {
  private readonly known = new Map<string, Known>()

  constructor(private readonly options: ReachabilityOptions) {}

  up(url: string): Promise<boolean> {
    const known = this.known.get(url)
    if (known?.asking !== undefined) return known.asking
    if (known !== undefined && this.options.now() - known.at < this.options.ttlMs) return Promise.resolve(known.up)
    const asking = this.options.probe(url).then((up) => {
      this.known.set(url, { up, at: this.options.now() })
      if (up !== (known?.up ?? true)) this.options.onChange(url, up)
      return up
    })
    this.known.set(url, { up: known?.up ?? true, at: known?.at ?? -Infinity, asking })
    return asking
  }
}

/** The host the Claude CLI sends a sign-in's renewal to; the API that `providerUrl` names is another one. */
export const CLAUDE_SIGN_IN = 'https://platform.claude.com'
/** The CLI renews from 5 minutes before the access token expires; a minute more, for the time a call waits. */
export const RENEWAL_NEAR_MS = 6 * 60_000

/** A CLI call in the folder may renew its sign-in now. A folder whose sign-in is over has nothing to renew. */
export function renewalDue({ accessExpiresAt, loginExpiresAt, erased }: CredentialTimes, now: number): boolean {
  if (accessExpiresAt === null || erased || (loginExpiresAt !== null && loginExpiresAt <= now)) return false
  return accessExpiresAt - now <= RENEWAL_NEAR_MS
}

const STEADY_ANSWERS = 3
const STEADY_GAP_MS = 5_000
const STEADY_FOR_MS = 60_000
const HOPELESS_MS = 2 * 60_000

export interface SteadyOptions {
  probe: () => Promise<boolean>
  now: () => number
  wait: (ms: number) => Promise<void>
}

/**
 * Whether the connection to a host holds, not only whether it answers once (EKR-245): the answer to a sign-in's renewal
 * lost on the way loses the sign-in, and the network comes and goes while a computer starts or wakes up. Ready after
 * three answers in a row, 5 s apart, and for a minute after them. A host that fails this for two minutes is taken as
 * ready too: something else blocks it, and waiting longer would only keep the account from being read. The two minutes
 * start anew when nobody asked for that long (the computer slept) and when the host answers after such a silence.
 */
export class SteadyHost {
  private provenAt = -Infinity
  private answeredAt = -Infinity
  private askedAt = -Infinity
  private failingSince: number | null = null
  private round: Promise<boolean> | undefined

  constructor(private readonly options: SteadyOptions) {}

  /** `patienceMs` — how long to go on with a host that comes and goes; one that does not answer at all is not waited for. */
  async ready(patienceMs = 0): Promise<boolean> {
    const { now, wait } = this.options
    const until = now() + patienceMs
    for (;;) {
      if (now() - this.provenAt < STEADY_FOR_MS) return true
      this.round ??= this.prove().finally(() => (this.round = undefined))
      if (await this.round) return true
      if (this.failingSince !== null && now() - this.failingSince >= HOPELESS_MS) return true
      if (now() + STEADY_GAP_MS >= until || !this.shaky()) return false
      await wait(STEADY_GAP_MS)
    }
  }

  /** The host comes and goes: it answered within a minute, but not steadily. */
  shaky(): boolean {
    const now = this.options.now()
    return now - this.provenAt >= STEADY_FOR_MS && now - this.answeredAt <= STEADY_FOR_MS
  }

  private async prove(): Promise<boolean> {
    const { probe, now, wait } = this.options
    if (now() - this.askedAt > HOPELESS_MS) this.failingSince = null
    this.askedAt = now()
    for (let answered = 0; answered < STEADY_ANSWERS; answered++) {
      if (answered > 0) await wait(STEADY_GAP_MS)
      const slept = answered > 0 && now() - this.answeredAt > 3 * STEADY_GAP_MS
      if (slept || !(await probe())) {
        this.failingSince ??= now()
        return false
      }
      if (this.failingSince !== null && now() - this.answeredAt >= HOPELESS_MS) this.failingSince = now()
      this.answeredAt = now()
    }
    this.provenAt = now()
    this.failingSince = null
    return true
  }
}
