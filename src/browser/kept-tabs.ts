import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { shutKey } from './host-helpers.js'

export interface KeptTab {
  project: string
  /** `ownerOf`. */
  owner: string
  name: string
  /** Where it is; empty — an empty page. */
  url: string
  /** The person's name for it. */
  label?: string
  opener?: 'agent' | 'person'
  lasts?: true
}

/**
 * The tabs that are to be there, on disk (BTN-2592, `docs/browser.md`): only a close on purpose takes one away, so one
 * with no page in a browser was closed by a restart or a crash, and opens again when the person looks at it.
 */
export class KeptTabs {
  private readonly tabs = new Map<string, KeptTab>()

  /** No `file` — nothing outlives this run. */
  constructor(
    private readonly file: string | undefined,
    private readonly log: (line: string) => void,
  ) {
    for (const tab of readState<KeptTab[]>(file) ?? []) this.tabs.set(keyOf(tab), tab)
  }

  get(key: string): KeptTab | undefined {
    return this.tabs.get(key)
  }

  of(project: string, owner: string): KeptTab[] {
    return [...this.tabs.values()].filter((tab) => tab.project === project && tab.owner === owner)
  }

  /** Each as `project/owner`. */
  owners(): Set<string> {
    return new Set([...this.tabs.values()].map((tab) => `${tab.project}/${tab.owner}`))
  }

  put(tab: KeptTab): void {
    this.tabs.set(keyOf(tab), tab)
    this.save()
  }

  change(key: string, change: Pick<Partial<KeptTab>, 'url' | 'label'>): void {
    const tab = this.tabs.get(key)
    if (tab === undefined) return
    this.tabs.set(key, { ...tab, ...change })
    this.save()
  }

  /** `false` — there was none. */
  delete(key: string): boolean {
    const there = this.tabs.delete(key)
    if (there) this.save()
    return there
  }

  deleteWhere(gone: (tab: KeptTab) => boolean): void {
    let changed = false
    for (const [key, tab] of this.tabs) if (gone(tab)) changed = this.tabs.delete(key)
    if (changed) this.save()
  }

  private save(): void {
    try {
      if (this.file !== undefined) writeState(this.file, [...this.tabs.values()])
    } catch (error) {
      this.log(`browser: the open tabs were not written down: ${(error as Error).message}`)
    }
  }
}

const keyOf = ({ project, owner, name }: KeptTab): string => shutKey(project, owner, name)

/** What `writeState` wrote; `undefined` — nothing readable. */
export function readState<T>(file: string | undefined): T | undefined {
  if (file === undefined) return undefined
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } catch {
    return undefined
  }
}

/** Whole or not at all, for this user alone: an address may carry what a site signs in by. */
export function writeState(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  writeFileSync(`${file}.new`, JSON.stringify(value), { mode: 0o600 })
  renameSync(`${file}.new`, file)
}
