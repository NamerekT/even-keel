import type { ReactNode } from 'react'
import type { Way } from '../accountAdd.js'
import type { Provider } from '../accounts.js'
import { t } from '../i18n/index.js'
import { CodexIcon, CopilotIcon, GiftIcon, KeyIcon, ServerIcon, TerminalIcon } from '../ui/icons.js'
import { AgentIcon } from './accountParts.js'

export interface WayText {
  title: string
  gets: string
  tip: string
  next: string
  rule: string
  action: string
}

/** A way's card texts, the hub's add dialog's and a machine elsewhere's alike. */
export function wayText(provider: Provider, way: Way): WayText {
  return (t.addAccount.way[provider] as Record<string, WayText>)[way.id]!
}

export function wayIcon(provider: Provider, way: Way): ReactNode {
  if (way.kind === 'key') return <KeyIcon />
  if (way.kind === 'cloud') return <ServerIcon />
  if (way.id === 'chatgpt') return <CodexIcon />
  if (way.id === 'copilot') return <CopilotIcon />
  if (way.id === 'free') return <GiftIcon />
  if (way.id === 'machine') return <TerminalIcon />
  return <AgentIcon agent={provider} />
}
