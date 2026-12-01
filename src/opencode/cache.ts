import type { CacheTtl } from '../sessions/transcript.js'

/**
 * The prompt cache's lifetime of an OpenCode call by its `<provider>/<model>` (`docs/sessions/cache.md`, "Every agent's
 * cache"): a Claude model, on Anthropic, Copilot or Zen alike, five minutes, Anthropic's default; an OpenAI model half an
 * hour. `null` — not known: Zen's DeepSeek and the rest outlive an hour or were never measured.
 */
export function opencodeTtl(model: string | null): CacheTtl | null {
  const slash = model?.indexOf('/') ?? -1
  if (model === null || slash < 0) return null
  const provider = model.slice(0, slash)
  const name = model.slice(slash + 1)
  if (provider === 'anthropic' || name.startsWith('claude')) return '5m'
  if (provider === 'openai' || name.startsWith('gpt-')) return '30m'
  return null
}
