import { forgejoBase } from '../ci/host.js'
import { notice, NoticeError } from '../notice/notice.js'
import { trackedFetch } from '../tracker/diagnostics.js'
import { fileGone, type ImportGone } from '../tracker/import.js'
import { limitOfResponse } from '../tracker/rate-limit.js'
import { CredentialsRefused, TrackerNotFound } from '../tracker/source.js'

export class ForgejoHttpError extends Error {
  constructor(readonly status: number) {
    super(`forgejo: HTTP ${status}`)
  }
}

/**
 * Forgejo's 403 for a token made without a scope the call needs (BTN-788): the token itself is alive — a CI's token
 * that has no issue scope reads the Actions on and is refused the issues — so it is no `CredentialsRefused`.
 */
export class ForgejoScopeError extends NoticeError {
  readonly status = 403

  constructor(scope: string) {
    super(notice('forgejo.scope', { scope }))
  }
}

/**
 * The scopes of the refusal, comma-separated: Forgejo's `required scope(s): [read:issue]` or Gitea's
 * `required scope(s), required=[read:organization], token scope=…` (BTN-1963); `null` — another refusal.
 */
function missingScope(body: string): string | null {
  const scopes = /required scope\(s\)(?:: |, required=)\[([^\]]*)\]/.exec(body)?.[1]?.trim()
  return scopes === undefined || scopes === '' ? null : scopes.split(/[\s,]+/).join(', ')
}

/**
 * The Gitea API Forgejo keeps (`/api/v1`), with the profile's token. A page holds at most the server's
 * `MAX_RESPONSE_ITEMS` (50 by default) whatever `limit` asks, so `collect` goes by `x-total-count`.
 */
export class ForgejoApi {
  readonly base: string

  constructor(web: string, private readonly token: string, private readonly timeoutMs: number, private readonly fetchImpl: typeof fetch = fetch) {
    this.base = `${forgejoBase(web)}/api/v1`
  }

  /** A `FormData` body goes as multipart, its content type set by fetch (BTN-895); any other as JSON. */
  async request(path: string, method = 'GET', body?: unknown): Promise<Response> {
    const form = body instanceof FormData
    const response = await trackedFetch(this.fetchImpl, `${this.base}${path}`, {
      method,
      headers: { authorization: `token ${this.token}`, accept: 'application/json', ...(form ? {} : { 'content-type': 'application/json' }), 'user-agent': 'even-keel' },
      signal: AbortSignal.timeout(this.timeoutMs),
      redirect: 'error',
      ...(body === undefined ? {} : { body: form ? body : JSON.stringify(body) }),
    }, path.replace(/\?.*$/, ''))
    if (response.ok) return response
    if (response.status === 403) {
      const text = await response.text().catch(() => '')
      const scope = missingScope(text)
      if (scope !== null) throw new ForgejoScopeError(scope)
      const limited = limitOfResponse('forgejo', response, text.slice(0, 200))
      if (limited !== null) throw limited
    } else {
      await response.body?.cancel()
      const limited = limitOfResponse('forgejo', response, '')
      if (limited !== null) throw limited
    }
    if (response.status === 401) throw new CredentialsRefused('forgejo: the token is refused (HTTP 401)')
    if (response.status === 404) throw new TrackerNotFound('forgejo: not found or the token cannot see it (HTTP 404)')
    throw new ForgejoHttpError(response.status)
  }

  async rest<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    const response = await this.request(path, method, body)
    // A 204 (an empty answer: a collaborator check, a deleted label) has no JSON.
    return (response.status === 204 ? undefined : await response.json()) as T
  }

  /** The authenticated web route serves bytes; the issue assets API serves only metadata. */
  async attachment(uuid: string): Promise<Response | null> {
    const response = await trackedFetch(this.fetchImpl, `${this.base.slice(0, -'/api/v1'.length)}/attachments/${encodeURIComponent(uuid)}`, {
      headers: { authorization: `token ${this.token}`, 'user-agent': 'even-keel' },
      signal: AbortSignal.timeout(this.timeoutMs),
      redirect: 'error',
    }, '/attachments/[redacted]')
    if (response.ok && response.body !== null) return response
    await response.body?.cancel()
    return null
  }

  /**
   * An attachment for the import, on the contract of `ImportFile.read`. A server that keeps its files in an object
   * storage may answer with a signed address there, fetched without the token; a redirect to the server itself is its
   * sign-in page, not a file.
   */
  async download(uuid: string): Promise<{ type: string; bytes: Uint8Array } | ImportGone> {
    const link = `${this.base.slice(0, -'/api/v1'.length)}/attachments/${encodeURIComponent(uuid)}`
    const get = (url: string, init: RequestInit) => trackedFetch(this.fetchImpl, url, { ...init, signal: AbortSignal.timeout(this.timeoutMs) }, '/attachments/[redacted]')
    let response = await get(link, { headers: { authorization: `token ${this.token}`, 'user-agent': 'even-keel' }, redirect: 'manual' })
    const location = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null
    if (location !== null) {
      await response.body?.cancel()
      const target = new URL(location, link)
      if (target.origin === new URL(link).origin) throw new Error(`forgejo: the attachment ${uuid} is redirected to ${target.pathname}`)
      response = await get(target.href, { headers: { 'user-agent': 'even-keel' } })
    }
    if (response.ok) return { type: response.headers.get('content-type') ?? '', bytes: new Uint8Array(await response.arrayBuffer()) }
    await response.body?.cancel()
    if (fileGone(response.status)) return { gone: `the server answered HTTP ${response.status}` }
    throw limitOfResponse('forgejo', response, '') ?? new ForgejoHttpError(response.status)
  }

  /**
   * An issue's whole timeline. Its `x-total-count` is the length of the page, not of the list, in Gitea and in Forgejo
   * through v13, and a page leaves out references the token may not see, so only an empty page ends it.
   */
  async timeline<T>(path: string): Promise<(T | null)[]> {
    const result: (T | null)[] = []
    for (let page = 1; ; page++) {
      const rows = (await this.rest<(T | null)[] | null>(`${path}?limit=50&page=${page}`)) ?? []
      if (rows.length === 0) return result
      result.push(...rows)
    }
  }

  async collect<T>(path: string, limit = 50): Promise<T[]> {
    const result: T[] = []
    for (let page = 1; ; page++) {
      const response = await this.request(`${path}${path.includes('?') ? '&' : '?'}limit=${limit}&page=${page}`)
      const rows = ((await response.json()) as T[] | null) ?? []
      result.push(...rows)
      const total = Number.parseInt(response.headers.get('x-total-count') ?? '', 10)
      if (rows.length === 0 || (Number.isNaN(total) ? rows.length < limit : result.length >= total)) return result
    }
  }
}
