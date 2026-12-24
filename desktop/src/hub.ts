/** The port of a hub nobody set another for (`EVEN_KEEL_PORT`). */
const USUAL_PORT = 4747
const MANIFEST = '/manifest.webmanifest'

/** What answers at an address. `elsewhere` — a sign-in of another site stands in front, `to` its host. */
export type HubCheck =
  | { kind: 'ok'; origin: string }
  | { kind: 'elsewhere'; origin: string; to: string }
  | { kind: 'refusedName' | 'notEvenKeel' | 'certificate' | 'unreachable'; origin: string }

export type HubFailure = Exclude<HubCheck['kind'], 'ok'> | 'badAddress'

export type HubFound = (HubCheck & { url: string }) | { kind: 'badAddress' }

/** `net.fetch` of Electron, as much of it as is needed. */
export type Get = (url: string) => Promise<{ status: number; url: string; text(): Promise<string> }>

/** `http` and `https` addresses alone; `null` — not an address. */
function urlOf(text: string): URL | null {
  if (/\s/.test(text)) return null
  try {
    const url = new URL(text)
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== '' ? url : null
  } catch {
    return null
  }
}

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i

/** This computer and the local network, where a hub is mostly on plain http. */
const isLocal = (host: string): boolean => !host.includes('.') || host.endsWith('.local') || /^\d+(\.\d+){3}$/.test(host)

/** The addresses to try for what the person typed, the likeliest first. */
export function originsOf(typed: string): string[] {
  const text = typed.trim()
  if (HAS_SCHEME.test(text)) {
    const url = urlOf(text)
    return url === null ? [] : [url.origin]
  }
  const url = urlOf(`http://${text}`)
  if (url === null || url.username !== '' || /^[a-z]+:[^\d]/i.test(text)) return []
  const secure = `https://${url.host}`
  const usual = url.port === '' ? [`http://${url.hostname}:${USUAL_PORT}`] : []
  return isLocal(url.hostname) ? [...usual, url.origin, secure] : [secure, url.origin, ...usual]
}

export async function checkHub(origin: string, get: Get): Promise<HubCheck> {
  let answer: Awaited<ReturnType<Get>>
  let body: string
  try {
    answer = await get(origin + MANIFEST)
    body = await answer.text()
  } catch (error) {
    return { kind: String(error).includes('ERR_CERT_') ? 'certificate' : 'unreachable', origin }
  }
  const at = new URL(answer.url === '' ? origin : answer.url)
  if (answer.status === 200 && isManifest(body)) return { kind: 'ok', origin: at.origin }
  if (at.hostname !== new URL(origin).hostname) return { kind: 'elsewhere', origin, to: at.host }
  // The hub without sign-ins asks its key before it gives any file (`tokenForm` of src/guard.ts).
  if (answer.status === 401 && body.includes('name="token"')) return { kind: 'ok', origin }
  if (answer.status === 403 && body.includes('Even Keel')) return { kind: 'refusedName', origin }
  return { kind: isAway(answer.status) ? 'unreachable' : 'notEvenKeel', origin }
}

/** The answers of a proxy whose hub is down, and of a hub whose page is being built. */
export const isAway = (status: number): boolean => status >= 502 && status <= 504

function isManifest(body: string): boolean {
  try {
    return (JSON.parse(body) as { name?: unknown }).name === 'Even Keel'
  } catch {
    return false
  }
}

const TELLING: HubCheck['kind'][] = ['ok', 'refusedName', 'elsewhere', 'certificate', 'notEvenKeel', 'unreachable']

/** How long the other ways are still waited for once one has answered: a closed port is often silence, not a refusal. */
const GRACE_MS = 1_500

/** Every way of `originsOf` at once: the first that is Even Keel, otherwise the one that says most of why not. */
export async function findHub(typed: string, get: Get, graceMs = GRACE_MS): Promise<HubFound> {
  const checks: (HubCheck | undefined)[] = []
  await new Promise<void>((done) => {
    const ways = originsOf(typed).map(async (origin, at) => {
      const check = (checks[at] = await checkHub(origin, get))
      if (check.kind !== 'unreachable') setTimeout(done, graceMs)
    })
    void Promise.all(ways).then(() => done())
  })
  const best = checks.reduce<HubCheck | null>((held, each) => (each !== undefined && (held === null || TELLING.indexOf(each.kind) < TELLING.indexOf(held.kind)) ? each : held), null)
  return best === null ? { kind: 'badAddress' } : { ...best, url: best.origin + pathOf(typed.trim()) }
}

/** An invitation's link opens on its own page, not on the hub's first. */
function pathOf(text: string): string {
  const url = urlOf(HAS_SCHEME.test(text) ? text : `http://${text}`)
  return url === null ? '/' : url.pathname + url.search + url.hash
}
