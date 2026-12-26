/** The words a speech model is told to expect. No `node:*` here: the page reads it too. */

/** What a developer says and a speech model hears as something else ("work tree"). */
export const WORDS: readonly string[] = [
  'Even Keel', 'Tally', 'Claude', 'Claude Code', 'Codex', 'OpenCode', 'Copilot', 'Gemini', 'worktree', 'pull request', 'merge', 'commit',
  'branch', 'rebase', 'push', 'dev', 'main', 'release', 'npm', 'typecheck', 'TypeScript', 'JavaScript', 'Python', 'React', 'Node.js', 'Vite',
  'WebSocket', 'API', 'JSON', 'backend', 'frontend', 'backlog', 'milestone', 'handoff', 'subagent', 'prompt', 'MCP', 'Docker', 'GitHub', 'GitLab', 'Linear', 'Jira',
]

/** The longest word taken, of the page's or the person's. */
export const MAX_WORD = 60
/** How many of the page's own are taken. */
const MAX_PAGE_WORDS = 20
/** Google's limit of one vocabulary. */
const MAX_VOCABULARY = 1_000
/** The person's own: with the built-in and the page's they stay within the vocabulary. */
export const MAX_OWN_WORDS = MAX_VOCABULARY - WORDS.length - MAX_PAGE_WORDS

const fit = (words: readonly string[]): string[] => words.map((word) => word.trim()).filter((word) => word !== '' && word.length <= MAX_WORD)

/** The words to expect: the common ones, the page's (its project's name) and the person's own. */
export function vocabularyOf(page: readonly string[] = [], own: readonly string[] = []): string[] {
  return [...new Set([...WORDS, ...fit(page).slice(0, MAX_PAGE_WORDS), ...fit(own)])].slice(0, MAX_VOCABULARY)
}
