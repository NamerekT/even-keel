// The types of `rules.mjs` for the service, which imports it (`src/tools/ruleFiles.ts`).
export function frontmatterOf(text: string): { yaml: string; body: string } | null
export function ruleBody(text: string): string
export function rulePaths(text: string): string[]
export function masksCover(masks: readonly string[], file: string): boolean
export function rulesIn(dir: string): string[]
