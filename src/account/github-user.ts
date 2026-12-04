import { createHash } from 'node:crypto'

const GITHUB_API = 'https://api.github.com'
/** How long a sign-in GitHub told no id of is not asked again. */
const RETRY_MS = 15 * 60_000

/**
 * A GitHub sign-in whose user is asked: a token (Copilot's own, OpenCode's `github-copilot`), or the login the Copilot
 * CLI names its own sign-in by, whose token Even Keel cannot read (the OS credential store).
 */
export type GithubSignIn = { token: string } | { login: string }

export interface GithubUsersOptions {
  timeoutMs: number
  fetch?: typeof fetch
  now?: () => number
}

/**
 * The numeric GitHub user id of a sign-in (EKR-171): one for every sign-in of that user, while two tokens of it have two
 * fingerprints and an e-mail is often hidden. A token is asked `GET /user`, a login the public `GET /users/<login>`;
 * each once by its fingerprint, then kept for the service's life, so a folder's refresh asks only for a new token.
 */
export class GithubUsers {
  private readonly known = new Map<string, string>()
  private readonly failed = new Map<string, number>()
  private readonly asking = new Map<string, Promise<string | undefined>>()
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number

  constructor(private readonly options: GithubUsersOptions) {
    this.fetchImpl = options.fetch ?? fetch
    this.now = options.now ?? Date.now
  }

  /** `undefined` — GitHub told none: a refused token, a failed request; asked again after a while. */
  async idOf(signIn: GithubSignIn): Promise<string | undefined> {
    const print = 'token' in signIn ? `token:${createHash('sha256').update(signIn.token).digest('base64url')}` : `login:${signIn.login.toLowerCase()}`
    const held = this.known.get(print)
    if (held !== undefined) return held
    const failedAt = this.failed.get(print)
    if (failedAt !== undefined && this.now() - failedAt < RETRY_MS) return undefined
    let asking = this.asking.get(print)
    if (asking === undefined) {
      asking = this.ask(signIn).then((id) => {
        if (id === undefined) this.failed.set(print, this.now())
        else {
          this.known.set(print, id)
          this.failed.delete(print)
        }
        return id
      }).finally(() => this.asking.delete(print))
      this.asking.set(print, asking)
    }
    return asking
  }

  private async ask(signIn: GithubSignIn): Promise<string | undefined> {
    const url = 'token' in signIn ? `${GITHUB_API}/user` : `${GITHUB_API}/users/${encodeURIComponent(signIn.login)}`
    const headers: Record<string, string> = { Accept: 'application/json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'even-keel' }
    if ('token' in signIn) headers.Authorization = `Bearer ${signIn.token}`
    try {
      const response = await this.fetchImpl(url, { headers, signal: AbortSignal.timeout(this.options.timeoutMs) })
      if (!response.ok) return undefined
      const id: unknown = ((await response.json().catch(() => undefined)) as Record<string, unknown> | undefined)?.id
      return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? String(id) : undefined
    } catch {
      // The error may name the request; the token never leaves this call.
      return undefined
    }
  }
}
