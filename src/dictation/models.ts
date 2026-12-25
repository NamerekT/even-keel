import { authorizationOf } from './ask.js'

/** What `/models` of a server says: its list, a page of a site in place of one, or the status it refused with; none — it is silent. */
export interface Listing {
  models?: string[]
  page?: boolean
  status?: number
}

export async function askModels({ url, key }: { url: string; key?: string | undefined }, request: typeof fetch, ms: number): Promise<Listing> {
  let response: Response
  let text: string
  try {
    response = await request(`${url}/models`, { headers: authorizationOf(key), signal: AbortSignal.timeout(ms) })
    text = await response.text()
  } catch {
    return {}
  }
  const { status } = response
  if (!response.ok) return { status }
  try {
    const data = (JSON.parse(text) as { data?: unknown } | null)?.data
    if (!Array.isArray(data)) return { status }
    return { status, models: [...new Set(data.map((each: { id?: unknown } | null) => each?.id).filter((id) => typeof id === 'string'))] }
  } catch {
    return { status, page: true }
  }
}
