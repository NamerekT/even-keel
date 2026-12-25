import { madeOnBranch } from './merged.js'
import type { Git, TaskLines } from './types.js'

/** Commits a call names on its command line: Windows takes 32,767 characters of it. */
const COMMITS_A_CALL = 400

/**
 * The lines a task's branch wrote, tests apart (BTN-2430), read before the cleanup deletes the branch. A merged branch
 * has no diff against main any more, so its own commits are summed: those the reflog says were made on it and the branch
 * still holds, without merges. A line written and then rewritten counts in both commits; a rebased branch counts what
 * its reflog names. `null` — no such branch, no reflog, or git failed: the cleanup goes on without the numbers.
 */
export async function taskLines(git: Git, repo: string, branch: string): Promise<TaskLines | null> {
  const ref = `refs/heads/${branch}`
  const reflog = await git(repo, ['reflog', 'show', '--format=%H %gs', ref, '--'])
  if (reflog.code !== 0) return null
  const entries = reflog.out.split(/\r?\n/).filter(Boolean)
  const start = entries.at(-1)
  if (start === undefined) return null
  // The first record is the branch's creation, unless the branch was made by its first commit.
  const from = madeOnBranch(subjectOf(start)) ? [] : ['--not', shaOf(start)]
  const held = await git(repo, ['rev-list', '--no-merges', ref, ...from, '--'])
  if (held.code !== 0) return null
  const inBranch = new Set(held.out.split(/\r?\n/).filter(Boolean))
  const own = [...new Set(entries.filter((entry) => madeOnBranch(subjectOf(entry))).map(shaOf))].filter((sha) => inBranch.has(sha))

  const lines: TaskLines = { added: 0, removed: 0, testAdded: 0, testRemoved: 0 }
  for (let at = 0; at < own.length; at += COMMITS_A_CALL) {
    const stat = await git(repo, ['log', '--no-walk', '--format=', '--numstat', '-M', '-z', ...own.slice(at, at + COMMITS_A_CALL), '--'])
    if (stat.code !== 0) return null
    addNumstat(lines, stat.out)
  }
  return lines
}

const shaOf = (entry: string): string => entry.slice(0, entry.indexOf(' '))
const subjectOf = (entry: string): string => entry.slice(entry.indexOf(' ') + 1)

/** `--numstat -z`: `added\tremoved\tpath\0`, a rename as `added\tremoved\t\0old\0new\0`, a binary file as `-\t-\t…`. */
function addNumstat(lines: TaskLines, out: string): void {
  const parts = out.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const [added, removed, ...rest] = parts[i]!.trimStart().split('\t')
    if (added === undefined || removed === undefined) continue
    let path = rest.join('\t')
    if (path === '') {
      path = parts[i + 2] ?? ''
      i += 2
    }
    const [plus, minus] = [Number(added) || 0, Number(removed) || 0]
    lines.added += plus
    lines.removed += minus
    if (!isTestFile(path)) continue
    lines.testAdded += plus
    lines.testRemoved += minus
  }
}

const TEST_DIRS = /(^|\/)(tests?|__tests__|__mocks__|specs?|e2e|fixtures?|[^/]*\.Tests?)\//i
const TEST_NAMES = /(\.(test|spec|fixture|cy)\.[^/.]+|(^|\/)test_[^/]+\.py|_(test|spec)\.[^/.]+|[a-z0-9](Tests?|Spec)\.(cs|java|kt|swift|php|scala))$/

/** Whether a file is a test or stands beside the tests, by the usual names of the common languages. */
export function isTestFile(path: string): boolean {
  return TEST_DIRS.test(path) || TEST_NAMES.test(path)
}
