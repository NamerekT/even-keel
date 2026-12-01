import type { AccountStatus } from '../account/model.js'
import type { RateLimits } from '../limits/model.js'
import { notice } from '../notice/notice.js'

export const copilotFreeRefused = () => notice('chain.opencodeCopilot', {})
export const copilotFreeNote = () => notice('account.opencodeCopilot', {})

interface OpenCodeEntry {
  agent: string
  status: AccountStatus | null
  limits?: RateLimits | null
}

export function hasCopilot(entry: Pick<OpenCodeEntry, 'agent' | 'status'>): boolean {
  return entry.agent === 'opencode' && providers(entry.status).includes('github-copilot')
}

/**
 * An OpenCode folder signed in to Copilot alone, on the Free plan (BTN-574): Free gives only the automatic model, and
 * OpenCode asks for models by name. A plan not read yet blocks nothing: the turn refuses on its own, with its reason.
 * A folder with another provider too runs on that one.
 */
export function copilotFree(entry: OpenCodeEntry): boolean {
  return hasCopilot(entry) && providers(entry.status).every(provider => provider === 'github-copilot') && entry.limits?.freePlan === true
}

function providers(status: AccountStatus | null): string[] {
  return status?.subscriptionType?.split(',').map(value => value.trim()).filter(Boolean) ?? []
}
