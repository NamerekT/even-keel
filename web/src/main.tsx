import { StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { isLanguage } from '../../src/language.js'
import { NoticeError } from '../../src/notice/notice.js'
import { answerFailure, reach } from './live/answer.js'
import type { CallIo, CallIoQuery } from '../../src/sessions/callIo.js'
import { cutQuery, type FeedCut } from '../../src/sessions/feed-cut.js'
import type { Feed } from '../../src/sessions/transcript.js'
import type { ProjectCheck, ProjectDraft, SessionRecord } from '../../src/state.js'
import type { SessionCheckpoint } from '../../src/stats/checkpoint.js'
import type { StatsAnswer } from '../../src/stats/model.js'
import type { LeaksInventory } from '../../src/stats/leaks.js'
import type { ToolsView } from '../../src/tools/model.js'
import type { TaskCard } from '../../src/tracker/card.js'
import type { TrackerVocabulary } from '../../src/tracker/source.js'
import type { AuthState } from '../../src/access/view.js'
import { App } from './App.js'
import { appEvents, appThat, followAnswers } from './desktop/app.js'
import { pickLanguage, setLanguage } from './i18n/index.js'
import { followView } from './live/background.js'
import { LiveConnection, type AttachedFile, type LiveSource, type QueryOptions } from './live/connection.js'
import { LiveProvider } from './live/context.js'
import { fitsKeepalive } from './pages/cardDrafts.js'
import { inMemory, unreadable } from './pages/fileCopy.js'
import type { AuthPost } from './pages/passkey.js'
import { InviteJoin } from './pages/InviteJoin.js'
import { cameraHere } from './pages/qrScan.js'
import { SignIn } from './pages/SignIn.js'
import { fetchOrNull, SESSION_WAIT_MS } from './live/reads.js'
import { pageIdle, reloadOnMissingChunk, watchBuild } from './live/reload.js'
import { watchTheme } from './theme.js'
import { taskCardChunk, transcriptWindowChunk } from './pages/chunks.js'
import { prefetchOnIdle } from './ui/prefetch.js'
import { watchWindows } from './ui/windowStack.js'
import './styles.css'

/**
 * The sign-in went from under the page (`docs/web/sign-in.md`, "Revoking"): a refused request — the token changed on a
 * hub without sign-ins — or the hub saying this browser is not in, its device revoked.
 */
async function signedOut(): Promise<boolean> {
  const response = await fetch('/api/auth/state', { cache: 'no-store' })
  if (response.status === 401) return true
  if (!response.ok) return false
  return !((await response.json()) as AuthState).signedIn
}

async function sendCommand(name: string, body: Record<string, unknown>, options?: QueryOptions): Promise<number | undefined> {
  const json = JSON.stringify(body)
  const response = await reach(`/api/${name}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: json,
    keepalive: options?.keepalive === true && fitsKeepalive(json),
  })
  const answer = (await response.json().catch(() => null)) as { error?: string; notice?: unknown; state?: unknown } | null
  if (!response.ok) throw answerFailure(`/api/${name}`, response.status, answer)
  return typeof answer?.state === 'number' ? answer.state : undefined
}

const fetchSession = (sessionId: string, signal?: AbortSignal) =>
  fetchOrNull<SessionRecord>(`/api/sessions/${encodeURIComponent(sessionId)}`, { signal, waitMs: SESSION_WAIT_MS })
const fetchTranscript = (sessionId: string, after: number, signal?: AbortSignal, cut?: FeedCut) => {
  const query = `after=${after}${cut === undefined ? '' : `&${cutQuery(cut)}`}`
  return fetchOrNull<Feed>(`/api/sessions/${encodeURIComponent(sessionId)}/transcript?${query}`, { signal, waitMs: SESSION_WAIT_MS })
}
const fetchCheckpoint = (sessionId: string) => fetchOrNull<SessionCheckpoint>(`/api/sessions/${encodeURIComponent(sessionId)}/checkpoint`)
const fetchCall = (sessionId: string, tool: string, query: CallIoQuery) => {
  const params = new URLSearchParams()
  if (query.subject !== undefined) params.set('subject', query.subject)
  if (query.all === true) params.set('all', '1')
  if (query.start === true) params.set('start', '1')
  return fetchOrNull<CallIo>(`/api/sessions/${encodeURIComponent(sessionId)}/calls/${encodeURIComponent(tool)}?${params}`)
}
const fetchTools = (project: string) => fetchOrNull<ToolsView>(`/api/projects/${encodeURIComponent(project)}/tools`)
const fetchVocabulary = (projectId: string) => fetchOrNull<TrackerVocabulary>(`/api/projects/${encodeURIComponent(projectId)}/vocabulary`)

async function fetchCard(task: string): Promise<TaskCard | null> {
  const path = `/api/tasks/${encodeURIComponent(task)}`
  const response = await fetch(path, { cache: 'no-store' })
  if (response.status === 404) return null
  const answer = (await response.json().catch(() => null)) as (TaskCard & { error?: string; notice?: unknown }) | null
  if (!response.ok) throw answerFailure(path, response.status, answer)
  return answer
}

async function sendQuery(name: string, body: object, options?: QueryOptions): Promise<unknown> {
  const json = JSON.stringify(body)
  const response = await reach(`/api/${name}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: json,
    // A bigger body goes the usual way: the card's local draft covers it if the tab is gone first.
    keepalive: options?.keepalive === true && fitsKeepalive(json),
    ...(options?.signal !== undefined && { signal: options.signal }),
  })
  const answer = (await response.json().catch(() => null)) as { error?: string; notice?: unknown } | null
  if (!response.ok) throw answerFailure(`/api/${name}`, response.status, answer)
  return answer
}

const checkProject = (draft: ProjectDraft, askTracker: boolean) => sendQuery('project/check', { ...draft, askTracker }) as Promise<ProjectCheck>

/** The bytes go as the body itself: no form encoding, the service writes them to disk as they come. */
async function sendFile(task: string, file: File): Promise<AttachedFile> {
  // Read first: a file the browser lost access to would fail the request as a bare "Failed to fetch" (BTN-1841).
  const { files: [copy], unread } = await inMemory([file])
  if (copy === undefined) throw new NoticeError(unreadable(unread))
  const path = `/api/builtin/attach?${new URLSearchParams({ task, name: file.name })}`
  const response = await reach(path, { method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream' }, body: copy })
  const answer = (await response.json().catch(() => null)) as (AttachedFile & { error?: string; notice?: unknown }) | null
  if (!response.ok) throw answerFailure(path, response.status, answer)
  return answer!
}

async function fetchStats<T>(path: string, search: URLSearchParams): Promise<StatsAnswer<T>> {
  const response = await fetch(`/api/stats/${path}?${search}`, { cache: 'no-store' })
  const answer = (await response.json().catch(() => null)) as (StatsAnswer<T> & { error?: string }) | null
  if (!response.ok) throw new Error(answer?.error ?? `/api/stats answered ${response.status}`)
  return answer!
}

async function fetchLeaksInventory(search: URLSearchParams): Promise<LeaksInventory> {
  const response = await fetch(`/api/leaks/inventory?${search}`, { cache: 'no-store' })
  const answer = (await response.json().catch(() => null)) as (LeaksInventory & { error?: string }) | null
  if (!response.ok || answer === null) throw new Error(answer?.error ?? `/api/leaks/inventory answered ${response.status}`)
  return answer
}

async function fetchLeakFile<T>(path: 'file' | 'growth', search: URLSearchParams): Promise<T> {
  const response = await reach(`/api/leaks/${path}?${search}`, { cache: 'no-store' })
  const answer = (await response.json().catch(() => null)) as (T & { error?: string; notice?: unknown }) | null
  if (!response.ok || answer === null) throw answerFailure(`/api/leaks/${path}`, response.status, answer)
  return answer
}

async function createSource(): Promise<LiveSource> {
  if (import.meta.env.MODE === 'fake') {
    ;(await import('./live/fakeDesktopDownloads.js')).fakeDesktopDownloads(location.search)
    return (await import('./live/fake.js')).createFakeSource(location.search)
  }

  const app = appThat('notify', window.evenKeelApp)
  followAnswers(app)
  const connection = new LiveConnection({
    signedOut,
    // Loaded anew, the page gets the sign-in screen or the form that asks for the new token.
    showSignIn: () => location.reload(),
    openEvents: () => appEvents(app, (url) => new EventSource(url)),
    sendCommand,
    fetchSession,
    fetchTranscript,
    fetchCheckpoint,
    fetchCall,
    fetchTools,
    fetchCard,
    fetchVocabulary,
    checkProject,
    sendQuery,
    sendFile,
    fetchStats,
    fetchLeaksInventory,
    fetchLeakFile,
  })
  const buildSeen = watchBuild({
    loaded: document.documentElement.outerHTML,
    fetchIndex: async () => {
      const response = await fetch('/', { cache: 'no-store' })
      if (!response.ok) throw new Error(`/ answered ${response.status}`)
      return response.text()
    },
    idle: () => pageIdle(document),
    reload: () => location.reload(),
    later: (check) => setTimeout(check, 2_000),
  })
  connection.subscribe(() => {
    const state = connection.snapshot().state
    if (state !== null) buildSeen(state.startedAt)
  })
  window.addEventListener('vite:preloadError', () => reloadOnMissingChunk(sessionStorage, Date.now(), () => location.reload()))
  connection.start()
  window.addEventListener('online', () => connection.retryNow())
  followView(connection)
  return connection
}

/** The sign-in screen instead of the page while this browser is not in (`docs/web/sign-in.md`); `false` — go on to the page. */
async function signInShown(): Promise<boolean> {
  const fake = import.meta.env.MODE === 'fake'
  if (location.pathname === INVITE_PATH) {
    const join = fake ? await fakeJoin() : await realJoin()
    if (join === null) return false
    render(fake, <InviteJoin {...join} />)
    return true
  }
  const asked = fake ? await fakeSignIn() : await realSignIn()
  if (asked === null) return false
  render(fake, <SignIn {...asked} />)
  return true
}

function render(fake: boolean, screen: ReactNode): void {
  // The configured language is behind the sign-in: the browser's, or `dev:fake`'s `?lang=`.
  const wanted = fake ? new URLSearchParams(location.search).get('lang') : null
  setLanguage(pickLanguage(wanted !== null && isLanguage(wanted) ? wanted : null, navigator.languages))
  createRoot(document.getElementById('root')!).render(<StrictMode>{screen}</StrictMode>)
}

type SignInProps = Parameters<typeof SignIn>[0]
type JoinProps = Parameters<typeof InviteJoin>[0]

/** The new device's door of an invitation (BTN-1655): `/invite#<secret>`, the secret never sent with the page's load. */
const INVITE_PATH = '/invite'

async function realJoin(): Promise<JoinProps | null> {
  const response = await fetch('/api/auth/state', { cache: 'no-store' }).catch(() => null)
  if (response === null || !response.ok) return null
  const state = (await response.json()) as AuthState
  const post: AuthPost = async <T,>(name: string, body: object) => (await sendQuery(name, body)) as T
  const device = async () => {
    const answer = await fetch('/api/auth/state', { cache: 'no-store' })
    return answer.ok ? ((await answer.json()) as AuthState).device : null
  }
  return { signedIn: !state.takesInvite, link: location.hash.slice(1), post, device, entered: () => location.replace('/') }
}

/** `dev:fake`'s `/invite`: signed in already, or with `?signIn` a new device (`?invite=` picks the outcome, `fakeAuth.ts`). */
async function fakeJoin(): Promise<JoinProps> {
  const { fakeSignInPost } = await import('./live/fakeAuth.js')
  const post: AuthPost = async <T,>(name: string, body: object) => {
    await new Promise((resolve) => setTimeout(resolve, 300))
    return (await fakeSignInPost(name, body as Record<string, unknown>)) as T
  }
  const search = new URLSearchParams(location.search)
  return { signedIn: !search.has('signIn'), link: location.hash.slice(1), post, device: async () => null, entered: () => location.replace('/') }
}

async function realSignIn(): Promise<SignInProps | null> {
  const response = await fetch('/api/auth/state', { cache: 'no-store' }).catch(() => null)
  // No answer or no sign-in on this hub: the page itself says what is wrong.
  if (response === null || !response.ok) return null
  const state = (await response.json()) as AuthState
  if (state.signedIn) return null
  const post: AuthPost = async <T,>(name: string, body: object) => (await sendQuery(name, body)) as T
  return { keySet: state.keySet, passkeyHere: state.passkeyHere, camera: await cameraHere(window), post, entered: () => location.reload() }
}

/**
 * `dev:fake` shows the screen on `?signIn` (`?signIn=nokey` — no owner key on the hub, `?signIn=nopasskeys` — a browser
 * without passkeys, `?signIn=elsewhere` — passkeys made only on other names, `?signIn=cancelled` — the passkey's dialog
 * closed, `?signIn=app` — closed in the desktop app); signing in drops the parameter.
 */
async function fakeSignIn(): Promise<SignInProps | null> {
  const search = new URLSearchParams(location.search)
  if (!search.has('signIn')) return null
  const { fakeSignInPost } = await import('./live/fakeAuth.js')
  const post: AuthPost = async <T,>(name: string, body: object) => {
    await new Promise((resolve) => setTimeout(resolve, 300))
    return fakeSignInPost(name, body as Record<string, unknown>) as T
  }
  const keySet = search.get('signIn') !== 'nokey'
  const passkeyHere = search.get('signIn') !== 'elsewhere'
  if (search.get('signIn') === 'app') window.evenKeelApp ??= { version: 'fake', can: [], device: { endpoint: '', id: '' }, notify() {}, clear() {}, onAnswer() {} }
  search.delete('signIn')
  const rest = search.toString()
  return { keySet, passkeyHere, camera: await cameraHere(window), post, entered: () => location.replace(`${location.pathname}${rest === '' ? '' : `?${rest}`}`) }
}

watchTheme()
watchWindows()
if (!(await signInShown())) {
  const source = await createSource()
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <LiveProvider source={source}>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </LiveProvider>
    </StrictMode>,
  )
  prefetchOnIdle([taskCardChunk.load, transcriptWindowChunk.load])
}
