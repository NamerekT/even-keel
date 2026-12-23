import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * A file that keeps its own "a request is out" flag locks the pressed button and its neighbours alike, so it must also
 * mark the pressed one: `whilePressed` or an `aria-busy` of its own (`docs/web/interface.md`, "Buttons"). The
 * exceptions below hand the flag to another file or have no button waiting.
 */
const EXCEPT = [
  // `ChatRenewDialog` takes the flag and marks its button.
  'pages/ChatContinueDialog.tsx',
  // The check runs by itself while the person types, no button starts it.
  'pages/ProjectAdd.tsx',
]

const ROOT = join(import.meta.dirname, '..')

// The disk itself, not import.meta.glob: vitest's module cache keeps a glob's old file list.
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.') ? [path] : []
  })

const unmarked = (source: string): boolean =>
  /const \[(busy|sending|saving|checking|starting), set\w+\] = useState(<boolean>)?\(false\)/.test(source) && !/\bwhilePressed\(|\baria-busy=/.test(source)

describe('buttons that wait for an answer', () => {
  it('finds a busy flag whose pressed button is not marked', () => {
    const flag = 'const [busy, setBusy] = useState(false)\n'
    expect(unmarked(flag)).toBe(true)
    expect(unmarked(`${flag}const save = () => whilePressed(async () => {})`)).toBe(false)
    expect(unmarked(`${flag}<button aria-busy={busy || undefined} />`)).toBe(false)
    expect(unmarked('const { send, sending } = useCommand()')).toBe(false)
  })

  it('every file with a busy flag marks the pressed button', () => {
    const found = sources(ROOT)
      .filter((path) => unmarked(readFileSync(path, 'utf8')))
      .map((path) => relative(ROOT, path).replaceAll('\\', '/'))
    expect(found.sort()).toEqual([...EXCEPT].sort())
  })
})
