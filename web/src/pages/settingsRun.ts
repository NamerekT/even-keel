import { PROVIDERS } from '../../../src/agent/providers.js'
import { t } from '../i18n/index.js'
import type { Values } from './settingsDraft.js'

/** The draft keys of a map by provider: `accounts.claude`, `accounts.codex`. */
export const providerKeys = (map: string, providers: readonly string[] = PROVIDERS): string[] => providers.map((provider) => `${map}.${provider}`)

export const providerValues = (map: string, values: Record<string, string>, providers: readonly string[] = PROVIDERS): Values =>
  Object.fromEntries(providers.map((provider) => [`${map}.${provider}`, values[provider] ?? '']))

/** The map back from the draft, blanks left out: the service drops what equals the default. */
export const providerMap = (map: string, values: Values, providers: readonly string[] = PROVIDERS): Record<string, string> =>
  Object.fromEntries(
    providers.flatMap((provider) => {
      const value = (values[`${map}.${provider}`] as string).trim()
      return value === '' ? [] : [[provider, value]]
    }),
  )

export const providerName = (provider: string): string => (t.settings.agents as Record<string, string>)[provider] ?? provider

export const providerOptions = (providers: readonly string[] = PROVIDERS): { value: string; label: string }[] =>
  providers.map((provider) => ({ value: provider, label: providerName(provider) }))
