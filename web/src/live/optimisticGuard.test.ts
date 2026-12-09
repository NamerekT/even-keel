import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * A switch or a checkbox that writes at once must answer the press itself (`useOptimistic`, `docs/web/response.md`):
 * one locked on a `useCommand().sending` locks every field of its form and shows the old value until the state comes.
 * The counts are what was left at BTN-2061, each file to go by its task; a dialog's own field locked while the
 * dialog submits (AddMachineDialog, BadgeDialog) stays. A count only goes down: lower it when a file is moved over.
 */
const BASELINE: Record<string, number> = {
  'layout/AddMachineDialog.tsx': 1,
  'layout/MachineJoined.tsx': 1,
  'layout/UnattendedRow.tsx': 1,
  'pages/BadgeDialog.tsx': 1,
  'pages/MachinePage.tsx': 1,
  'pages/NotifySettings.tsx': 2,
  'pages/ProjectMachineSettings.tsx': 1,
  'pages/ProjectMachinesTab.tsx': 1,
  'pages/SettingsProfiles.tsx': 1,
  'pages/SharedSettings.tsx': 2,
  'tools/PackageCatalog.tsx': 2,
  'tools/ProjectPackages.tsx': 1,
}

const ROOT = join(import.meta.dirname, '..')

// The disk itself, not import.meta.glob: vitest's module cache keeps a glob's old file list.
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return entry.name.endsWith('.tsx') && !entry.name.includes('.test.') ? [path] : []
  })

/** The opening tag from `start`, up to its `>` outside braces. */
const tagAt = (source: string, start: number) => {
  let depth = 0
  for (let at = start; at < source.length; at++) {
    const char = source[at]
    if (char === '{') depth++
    else if (char === '}') depth--
    else if (char === '>' && depth === 0 && source[at - 1] !== '=') return source.slice(start, at)
  }
  return source.slice(start)
}

function lockedToggles(source: string): number {
  let count = 0
  for (const match of source.matchAll(/<[A-Za-z]*Switch[A-Za-z]*\b|<input\b/g)) {
    const tag = tagAt(source, match.index)
    if (tag.startsWith('<input') && !/type="(checkbox|radio)"/.test(tag)) continue
    if (/\bonChange=/.test(tag) && /\bdisabled=\{[^}]*\bsending\b/.test(tag)) count++
  }
  return count
}

describe('toggles that write at once', () => {
  it('counts a switch or a checkbox locked on sending', () => {
    expect(lockedToggles('<Switch checked={on} disabled={sending} onChange={(on) => void send("x", { on })} />')).toBe(1)
    expect(lockedToggles('<SwitchField checked={on} disabled={modes.sending} onChange={change} />')).toBe(1)
    expect(lockedToggles('<input type="checkbox" checked={on} disabled={sending} onChange={change} />')).toBe(1)
    expect(lockedToggles('<input type="text" value={v} disabled={sending} onChange={change} />')).toBe(0)
    expect(lockedToggles('<Switch checked={column.shown(id)} onChange={(on) => column.set(id, on)} />')).toBe(0)
  })

  it('no file has more than its count left', () => {
    const counts = Object.fromEntries(
      sources(ROOT)
        .map((path) => [relative(ROOT, path).replaceAll('\\', '/'), lockedToggles(readFileSync(path, 'utf8'))] as const)
        .filter(([, count]) => count > 0),
    )
    const over = Object.entries(counts).filter(([file, count]) => count > (BASELINE[file] ?? 0))
    expect(over, 'a toggle that writes at once goes through useOptimistic, not disabled={sending}').toEqual([])
    const lower = Object.entries(BASELINE).filter(([file, count]) => (counts[file] ?? 0) < count)
    expect(lower, 'fewer locked toggles than the baseline: lower its count').toEqual([])
  })
})
