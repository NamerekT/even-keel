import { fail } from '../notice/notice.js'
import { CredentialsRefused, TrackerNotFound } from '../tracker/source.js'
import { trackedFetch } from '../tracker/diagnostics.js'
import { fileGone, type ImportGone } from '../tracker/import.js'
import { limitOfResponse } from '../tracker/rate-limit.js'
import { httpTransient } from '../tracker/transient.js'

export const GITLAB_URL = 'GITLAB_URL'
export const GITLAB_TOKEN = 'GITLAB_TOKEN'

export function webUrl(values: Readonly<Record<string, string | undefined>>): string {
  const value = (values[GITLAB_URL] || 'https://gitlab.com').trim().replace(/\/+$/, '')
  try {
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname.endsWith('/api/v4')) throw new Error()
    return value
  } catch {
    throw fail('gitlab.url', {})
  }
}

export class GitlabHttpError extends Error {
  constructor(readonly status: number) {
    super(`gitlab: HTTP ${status}`)
  }
}

/** A refusal of GitLab that passes by itself (`ImportSource.transient`). */
export const gitlabTransient = (error: unknown): boolean => httpTransient(error, (each) => (each instanceof GitlabHttpError ? each.status : undefined))

export class GitlabApi {
  constructor(readonly web: string, private readonly token: string, private readonly timeoutMs: number, private readonly fetchImpl: typeof fetch = fetch) {}

  /** A `FormData` body goes as multipart, its content type set by fetch (BTN-895); any other as JSON. */
  async request(path: string, method = 'GET', body?: unknown): Promise<Response> {
    const form = body instanceof FormData
    const response = await trackedFetch(this.fetchImpl, `${this.web}${path}`, {
      method,
      headers: { 'private-token': this.token, ...(form ? {} : { 'content-type': 'application/json' }), 'user-agent': 'even-keel' },
      signal: AbortSignal.timeout(this.timeoutMs),
      redirect: 'error',
      ...(body === undefined ? {} : { body: form ? body : JSON.stringify(body) }),
    }, path)
    if (response.ok) return response
    await response.body?.cancel()
    const limited = limitOfResponse('gitlab', response, '')
    if (limited !== null) throw limited
    if (response.status === 401) throw new CredentialsRefused('gitlab: the token is refused (HTTP 401)')
    if (response.status === 404) throw new TrackerNotFound('gitlab: not found or the token cannot see it (HTTP 404)')
    throw new GitlabHttpError(response.status)
  }

  async rest<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    return await (await this.request(`/api/v4${path}`, method, body)).json() as T
  }

  /**
   * A project's upload for the import, on the contract of `ImportFile.read`. A server that keeps its files in an object
   * storage may answer with a signed address there, fetched without the token.
   */
  async download(path: string): Promise<{ type: string; bytes: Uint8Array } | ImportGone> {
    const link = `${this.web}/api/v4${path}`
    const get = (url: string, init: RequestInit) => trackedFetch(this.fetchImpl, url, { ...init, signal: AbortSignal.timeout(this.timeoutMs) }, path)
    let response = await get(link, { headers: { 'private-token': this.token, 'user-agent': 'even-keel' }, redirect: 'manual' })
    const location = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null
    if (location !== null) {
      await response.body?.cancel()
      const target = new URL(location, link)
      if (target.origin === new URL(link).origin) throw new Error(`gitlab: the upload is redirected to ${target.pathname}`)
      response = await get(target.href, { headers: { 'user-agent': 'even-keel' } })
    }
    if (response.ok) return { type: response.headers.get('content-type') ?? '', bytes: new Uint8Array(await response.arrayBuffer()) }
    await response.body?.cancel()
    if (fileGone(response.status)) return { gone: `the server answered HTTP ${response.status}` }
    throw limitOfResponse('gitlab', response, '') ?? new GitlabHttpError(response.status)
  }

  async collect<T>(path: string): Promise<T[]> {
    const result: T[] = []
    let page = '1'
    const seen = new Set<string>()
    while (page) {
      if (seen.has(page) || !/^[1-9]\d*$/.test(page)) throw new Error('gitlab: invalid pagination')
      seen.add(page)
      const response = await this.request(`/api/v4${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`)
      const rows = await response.json() as T[]
      result.push(...rows)
      page = response.headers.get('x-next-page') ?? (rows.length === 100 ? String(Number(page) + 1) : '')
    }
    return result
  }
}
