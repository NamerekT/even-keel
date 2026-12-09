import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * A switch, a checkbox or a `Select` that writes at once must answer the press itself (`useOptimistic`,
 * `docs/web/response.md`): one locked on a `useCommand().sending` or a card's `editor.busy` locks every field of its
 * form and shows the old value until the state comes. What is left writes nothing at once: a dialog's own field locked
 * while the dialog submits (AddMachineDialog, BadgeDialog, the projects picked in MachineJoined that its "Connect"
 * sends), a draft its own button saves (a task's run, a machine's memory folder). A count only goes down.
 */
const BASELINE: Record<string, number> = {
  'layout/AddMachineDialog.tsx': 1,
  'layout/MachineJoined.tsx': 1,
  'pages/BadgeDialog.tsx': 1,
  'pages/MachineMemoryCard.tsx': 1,
  'pages/TaskRunPick.tsx': 2,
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
  for (const match of source.matchAll(/<[A-Za-z]*Switch[A-Za-z]*\b|<Select\b|<input\b/g)) {
    const tag = tagAt(source, match.index)
    if (tag.startsWith('<input') && !/type="(checkbox|radio)"/.test(tag)) continue
    if (/\bonChange=/.test(tag) && /\bdisabled=\{[^}]*\b(sending|editor\.busy)\b/.test(tag)) count++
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

  it('counts a Select locked on sending or on a card editor', () => {
    expect(lockedToggles('<Select value={v} options={o} disabled={sending} onChange={pick} />')).toBe(1)
    expect(lockedToggles('<Select\n  value={card.priority}\n  disabled={editor.busy}\n  onChange={(next) => edit(next)}\n/>')).toBe(1)
    expect(lockedToggles('<Select value={pick.shown} busy={pick.busy} options={o} onChange={pick.set} />')).toBe(0)
    expect(lockedToggles('<Selection disabled={sending} onChange={pick} />')).toBe(0)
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
