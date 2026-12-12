/** Once a day, so that Even Keel knows each model by every agent's name; the request says nothing of the user. */
const URL = 'https://models.dev/api.json'
const TIMEOUT_MS = 60_000

/** The whole catalogue, ~7 MB. Its own module, so that the benches of the service reach no network. */
export async function downloadModelsDev(): Promise<unknown> {
  const response = await fetch(URL, { signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}
