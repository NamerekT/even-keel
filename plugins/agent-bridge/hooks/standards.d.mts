// The types of what the service takes from `standards.mjs` (`src/sessions/project-changes.ts`).
export function callOf(tool: string, input: unknown): { kind: 'read' | 'edit'; paths: string[] } | null
