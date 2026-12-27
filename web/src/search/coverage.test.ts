// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EvenKeelState } from '../../../src/state.js'
import { setLanguage } from '../i18n/index.js'
import type { Language } from '../../../src/language.js'
import { MachineFilterProvider } from '../layout/MachineFilter.js'
import { LiveProvider, useLive } from '../live/context.js'
import { createFakeSource } from '../live/fake.js'
import { profileGroup } from '../pages/ProfileRules.js'
import { GROUPS as PROJECT_GROUPS } from '../pages/projectSettingsDraft.js'
import { SettingsPanel } from '../pages/SettingsPanel.js'
import { openTab, projectScope, SHARED_SCOPE } from '../pages/settingsStore.js'
import { SharedSettings } from '../pages/SharedSettings.js'
import { GROUPS as SHARED_GROUPS } from '../pages/sharedGroups.js'
import { MachinePage } from '../pages/MachinePage.js'
import { needlesOf, ranked, type Hit } from './match.js'
import { MACHINE_PAGE_ENTRIES, MACHINE_VIEW_ENTRIES, PROJECT_ENTRIES, SHARED_ENTRIES, type MachineEntry, type SettingEntry } from './settings.js'
import { settingSource } from './sources.js'

/**
 * Nothing on the settings is left out of the search (BTN-2090): every group of the shared settings and every tab of a
 * project's panel is drawn on the fake state, and the search for each field's label, in both languages, finds the entry
 * of that group the field belongs to — its own, or the one whose `parts` hold it. Fields shown only in some states
 * are drawn by more variants of the fake state. No list of fields is kept here.
 */

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

/** The fake states the settings are drawn on: the plain one and one with machines elsewhere (the pool's fields) and the question about foreign sites on (their list). */
const VARIANTS = ['?delay=0', '?delay=0&machines=two&askForeign=on'] as const
const LANGUAGES: readonly Language[] = ['en', 'ru']

let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.innerHTML = ''
  setLanguage('en')
})

function SharedPage() {
  const { state } = useLive()
  return state === null ? null : createElement(SharedSettings, { state })
}

function ProjectPanel() {
  const { state } = useLive()
  if (state === null) return null
  const project = state.projects[0]!
  return createElement(SettingsPanel, { project, form: state.config.projects[project]!, config: state.config, configError: null, tasks: [], onClose: () => {} })
}

function MachinePageAt() {
  const { state } = useLive()
  return state === null ? null : createElement(Routes, null, createElement(Route, { path: '/machines/:id', element: createElement(MachinePage, { state }) }))
}

async function drawn(variant: string, page: () => ReturnType<typeof createElement> | null, path = '/'): Promise<{ host: HTMLElement; state: EvenKeelState }> {
  const source = createFakeSource(variant)
  const host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  const tree = createElement(MemoryRouter, { initialEntries: [path] }, createElement(LiveProvider, { source, children: createElement(MachineFilterProvider, null, createElement(page)) }))
  await act(async () => root!.render(tree))
  return { host, state: source.snapshot().state! }
}

/**
 * Lets the page's own reads (a machine's page, the header's machines, a project's pool) land and its loader step out
 * (`LOADER_MS`, ~300 ms), until `ready` holds or a second passes.
 */
async function settled(host: HTMLElement, ready: string): Promise<void> {
  for (let waited = 0; waited < 1000 && host.querySelector(ready) === null; waited += 50) await act(async () => new Promise((resolve) => setTimeout(resolve, 50)))
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
}

const labelsIn = (host: HTMLElement) => [...host.querySelectorAll('.settings__label')].map((each) => each.textContent?.trim() ?? '').filter((text) => text !== '')

/** A machine's fields the search misses, as `missed`: the hits under `prefix` hold no entry whose label or parts it is. */
function missedOfMachine(hits: readonly Hit[], prefix: string, entries: readonly MachineEntry[], own: boolean, labels: readonly string[]): string[] {
  return labels.filter((label) => {
    const found = ranked(hits, needlesOf(label), null).filter((hit) => hit.id.startsWith(prefix))
    return !found.some((hit) => {
      const entry = entries.find((each) => hit.id === `${prefix}${each.id}`)
      return entry !== undefined && (entry.label(own) === label || entry.parts?.().includes(label) === true)
    })
  })
}

const HOW_MACHINE =
  "A field of a machine's page or of a project's machine view the search does not find. Add an entry for it to MACHINE_PAGE_ENTRIES " +
  "or MACHINE_VIEW_ENTRIES (web/src/search/settings.ts), or put its label into the `parts` of the setting it is a piece of."

/** Opens a tab and lets its effects settle; the labels of the fields it draws then, and the card titles. */
async function labelsOn(host: HTMLElement, scope: string, tab: string): Promise<{ labels: string[]; titles: string[] }> {
  await act(async () => openTab(scope, tab))
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  const texts = (selector: string) => [...host.querySelectorAll(selector)].map((each) => each.textContent?.trim() ?? '').filter((text) => text !== '')
  return { labels: texts('.settings__label'), titles: texts('.settings__heading-title') }
}

/** The labels the search misses: none of the group's entries the query by a label finds holds it. */
function missed<G extends string>(state: EvenKeelState, current: string | undefined, entries: readonly SettingEntry<G>[], group: G, labels: readonly string[]): string[] {
  const hits = settingSource.hits({ state, chats: new Map(), current })
  const prefix = current === undefined ? 'setting:shared:' : `setting:${current}:`
  return labels.filter((label) => {
    const found = ranked(hits, needlesOf(label), null).filter((hit) => hit.id.startsWith(prefix))
    return !found.some((hit) => {
      const entry = entries.find((each) => each.group === group && hit.id === `${prefix}${each.id}`)
      return entry !== undefined && (entry.label() === label || entry.parts?.(state).includes(label) === true)
    })
  })
}

const HOW =
  'A field of the settings the search does not find. Add an entry for it to SHARED_ENTRIES or PROJECT_ENTRIES (web/src/search/settings.ts), ' +
  "or, if it is a piece of a larger setting (a row of a table, one of a list of switches), put its label into that entry's `parts`."

describe('the search finds every field of the settings (BTN-2090)', () => {
  /** Every entry's label as the page draws it, gathered over the variants: an entry no screen draws is left over. */
  const shownShared = new Set<string>()
  const shownProject = new Set<string>()

  for (const language of LANGUAGES)
    for (const variant of VARIANTS) {
      it(`shared settings, ${language}, ${variant}`, async () => {
        setLanguage(language)
        const { host, state } = await drawn(variant, SharedPage)
        const ruled = state.profiles.profiles.filter((profile) => state.profiles.kinds.some((kind) => kind.kind === profile.kind && kind.tracker))
        const tabs = [...SHARED_GROUPS.map((group) => ({ tab: group.id as string, group: group.id })), ...ruled.map((profile) => ({ tab: profileGroup(profile.id), group: 'rules' as const }))]
        const misses: string[] = []
        for (const { tab, group } of tabs) {
          const { labels, titles } = await labelsOn(host, SHARED_SCOPE, tab)
          misses.push(...missed(state, undefined, SHARED_ENTRIES, group, labels).map((label) => `${tab}: ${label}`))
          if (language === 'en') for (const text of [...labels, ...titles]) shownShared.add(`${group}\n${text}`)
        }
        expect(misses, HOW).toEqual([])
      })

      it(`a project's settings, ${language}, ${variant}`, async () => {
        setLanguage(language)
        const { host, state } = await drawn(variant, ProjectPanel)
        const project = state.projects[0]!
        const misses: string[] = []
        for (const group of PROJECT_GROUPS) {
          const { labels, titles } = await labelsOn(host, projectScope(project), group.id)
          // A tab the panel does not show falls back to the first; its fields are the first tab's, already looked at.
          if (host.querySelector(`[role="tab"][aria-selected="true"]`)?.id.endsWith(group.id) === false) continue
          misses.push(...missed(state, project, PROJECT_ENTRIES, group.id, labels).map((label) => `${group.id}: ${label}`))
          if (language === 'en') for (const text of [...labels, ...titles]) shownProject.add(`${group.id}\n${text}`)
        }
        expect(misses, HOW).toEqual([])
      })
    }

  /** The machines' entries some screen drew, by id, gathered over the machines. */
  const shownMachinePage = new Set<string>()
  const shownMachineView = new Set<string>()
  /**
   * The machines' screens exist only with machines elsewhere: the hub's own machine and those, and the project viewed.
   * A machine's view of a project draws its fields only for a machine of the project's pool: both are in it here.
   */
  const MACHINES = VARIANTS[1]
  const POOLED = '?delay=0&machines=pooledCommands'
  const fake = createFakeSource(MACHINES).snapshot().state!
  const FAKE_MACHINES = fake.liveMachines ?? Object.keys(fake.machineNames ?? {})
  const FAKE_PROJECT = fake.projects[0]!

  it('has the hub and machines elsewhere to draw', () => expect(FAKE_MACHINES.length).toBeGreaterThan(1))

  for (const language of LANGUAGES)
    for (const machine of FAKE_MACHINES) {
      it(`a machine's page, ${language}, ${machine}`, async () => {
        setLanguage(language)
        const { host, state } = await drawn(MACHINES, MachinePageAt, `/machines/${machine}`)
        await settled(host, '.machine-page .settings__field')
        const own = machine === state.ownMachine
        const labels = labelsIn(host)
        expect(labels, 'the machine page drew no fields').not.toEqual([])
        const hits = settingSource.hits({ state, chats: new Map() })
        expect(missedOfMachine(hits, `setting:machine:${machine}:`, MACHINE_PAGE_ENTRIES, own, labels), HOW_MACHINE).toEqual([])
        for (const entry of MACHINE_PAGE_ENTRIES) if (labels.includes(entry.label(own))) shownMachinePage.add(entry.id)
      })

      it(`a project's machine view, ${language}, ${machine}`, async () => {
        setLanguage(language)
        const { host, state } = await drawn(POOLED, ProjectPanel, `/p/${encodeURIComponent(FAKE_PROJECT)}?machine=${machine}`)
        // The project's pool is read last: the folder's field comes with it.
        await settled(host, '.settings__form .pool__folder')
        const project = state.projects[0]!
        const own = machine === state.ownMachine
        expect(host.querySelector('.settings__machine'), 'the panel shows no machine view').not.toBeNull()
        const labels = labelsIn(host)
        expect(labels, 'the machine view drew no fields').not.toEqual([])
        const hits = settingSource.hits({ state, chats: new Map(), current: project, machine })
        expect(missedOfMachine(hits, `setting:${project}:`, MACHINE_VIEW_ENTRIES, own, labels), HOW_MACHINE).toEqual([])
        for (const entry of MACHINE_VIEW_ENTRIES) if (labels.includes(entry.label(own))) shownMachineView.add(entry.id)
      })
    }

  it("leaves no machine's entry no screen draws", () => {
    const stale = (entries: readonly MachineEntry[], shown: Set<string>) => entries.filter((entry) => !shown.has(entry.id)).map((entry) => entry.id)
    expect(stale(MACHINE_PAGE_ENTRIES, shownMachinePage), "An entry of web/src/search/settings.ts no machine's page draws: the field was renamed or removed").toEqual([])
    expect(stale(MACHINE_VIEW_ENTRIES, shownMachineView), "An entry of web/src/search/settings.ts no project's machine view draws: the field was renamed or removed").toEqual([])
  })

  it('leaves no entry the settings do not draw', () => {
    setLanguage('en')
    const stale = (entries: readonly SettingEntry<string>[], shown: Set<string>) => entries.filter((entry) => !shown.has(`${entry.group}\n${entry.label()}`)).map((entry) => `${entry.group}: ${entry.id}`)
    expect(stale(SHARED_ENTRIES, shownShared), 'An entry of web/src/search/settings.ts whose label no settings tab draws: the field was renamed or removed').toEqual([])
    expect(stale(PROJECT_ENTRIES, shownProject), 'An entry of web/src/search/settings.ts whose label no settings tab draws: the field was renamed or removed').toEqual([])
  })

  it('has entries in every group of the shared settings and every tab of a project', () => {
    expect(SHARED_GROUPS.filter((group) => !SHARED_ENTRIES.some((entry) => entry.group === group.id)).map((group) => group.id)).toEqual([])
    expect(PROJECT_GROUPS.filter((group) => !PROJECT_ENTRIES.some((entry) => entry.group === group.id)).map((group) => group.id)).toEqual([])
  })
})
