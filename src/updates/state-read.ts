import type { UpdateTarget } from './model.js'

/** `/api/state` answered with an error; `storageNewer` — a blocked service whose stored state is from a newer version. */
export class ServiceAnswerError extends Error {
  constructor(
    readonly status: number,
    readonly storageNewer: boolean,
    detail: string | undefined,
  ) {
    super(`HTTP ${status}${detail === undefined ? '' : `: ${detail}`}`)
  }
}

/**
 * The service's `/api/state` as the update process reads it (EKR-167): with the owner key, so the service's own name
 * on the network lets it in; without one, the guard gives such a request from this machine only the probe.
 */
export async function readServiceState(url: string, token: string | undefined): Promise<Record<string, unknown>> {
  const key = token?.trim() ?? ''
  const response = await fetch(url, { headers: key === '' ? {} : { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(5_000) })
  if (response.ok) return (await response.json()) as Record<string, unknown>
  const body = (await response.json().catch(() => null)) as { error?: unknown; notice?: { code?: unknown } } | null
  const code = body?.notice?.code
  const storageNewer = typeof code === 'string' && code.startsWith('storage.newer')
  throw new ServiceAnswerError(response.status, storageNewer, typeof body?.error === 'string' ? body.error : undefined)
}

/** What brings the version back whose storage steps the one rolled back to cannot read. */
export function recoveryOf(target: UpdateTarget, from: string, npmPackage: boolean): string {
  const how = npmPackage ? ` from a terminal: even-keel update ${target.version}` : `: git checkout ${target.tag}, npm ci, npm run build, then start the service`
  return `${from} cannot read the stored state ${target.version} already moved on; bring ${target.version} back${how}`
}
