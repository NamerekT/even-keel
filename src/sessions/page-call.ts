/** A call of the browser server's tools, by whatever name the agent gives an MCP tool (`mcp__…__`, `server_`, `server.`). */
const PAGE_CALL = /(?:^|[_.-])browser(?:__|_|\.|-)tab_(open|look|act|shot|motion|grid|list|close)$/

/** The tab a call without a name works in (`src/browser/server.ts`). */
const MAIN_TAB = 'main'
const MAX_URL = 2_000
/** A call takes fewer steps than this; a broken one may hold anything. */
const MAX_STEPS = 50

/** What a call did in the session's browser (BTN-2221), for the page to say it in words: never what was typed or chosen. */
export interface PageCall {
  does: 'open' | 'look' | 'act' | 'shot' | 'motion' | 'grid' | 'list' | 'close'
  tab: string
  /** The address it opened, or compared; absent for a file of the session's folder. */
  url?: string
  /** The kinds of the steps of an `act`, in order: `click`, `type`… */
  steps?: string[]
}

export function pageCallOf(name: string, input: Record<string, unknown>): PageCall | undefined {
  const does = PAGE_CALL.exec(name)?.[1] as PageCall['does'] | undefined
  if (does === undefined) return undefined
  const steps = does === 'act' && Array.isArray(input.steps) ? input.steps.slice(0, MAX_STEPS).flatMap((step: unknown) => kindOf(step)) : []
  return {
    does,
    tab: typeof input.tab === 'string' && input.tab !== '' ? input.tab : MAIN_TAB,
    ...((does === 'open' || does === 'grid') && typeof input.url === 'string' && input.url !== '' && input.url.length <= MAX_URL && { url: input.url }),
    ...(steps.length > 0 && { steps }),
  }
}

function kindOf(step: unknown): string[] {
  const kind = typeof step === 'object' && step !== null ? (step as { do?: unknown }).do : undefined
  return typeof kind === 'string' && kind.length <= 20 ? [kind] : []
}
