export const LANGUAGES = ['en', 'ru'] as const

export type Language = (typeof LANGUAGES)[number]

interface PromptLanguages {
  promptLanguage: Language
  settings: Record<string, { promptLanguage: Language } | undefined>
}

/** The language of the project's prompts: its own, else the shared one. */
export function promptLanguageOf(config: PromptLanguages, project?: string): Language {
  return (project === undefined ? undefined : config.settings[project]?.promptLanguage) ?? config.promptLanguage
}

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value)
}
