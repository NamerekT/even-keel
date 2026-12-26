import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_RULES } from '../chain/rules.js'
import { promptLines } from '../taskmcp/vocabulary.js'
import type { Tracker } from '../tracker/source.js'
import { promptTrackers } from './vocabulary.js'

const VOCABULARY = { statuses: [{ name: 'Backlog', category: 'UnStarted' as const }, { name: 'Ready', category: 'ToDo' as const }], labels: ['Manual', 'Question'], milestones: ['v1'] }

/** Project `p1` on Huly with a GitHub feed `f1` and a feed `f2` of a tracker the tasks tools do not know; `down` — links that fail. */
function context(down: string[] = []) {
  const tracker = { vocabulary: async () => VOCABULARY, editor: {} } as unknown as Tracker
  return {
    configStore: { current: { feeds: { p1: [{ id: 'f1' }, { id: 'f2' }] }, settings: { p1: { sessionLabels: true } } } },
    readers: () => ({ projects: {}, keys: { p1: 'BTN', f1: 'BTNGH', f2: 'OLD' }, trackers: { p1: 'huly', f1: 'github', f2: 'removed' }, trackerProjects: {}, owners: {} }),
    linkOf: (id: string) => ({ aside: async <T>(call: (each: Tracker) => Promise<T>) => (down.includes(id) ? Promise.reject(new Error('down')) : call(tracker)) }),
    readerRules: (id: string) => ({ ...DEFAULT_RULES, excludedLabels: ['Manual'], ...(id === 'f1' && { active: ['Backlog'] }) }),
  } as never
}

describe('promptTrackers', () => {
  it("reads each served tracker's terms by its own rules, the project's first", async () => {
    const trackers = await promptTrackers(context(), 'p1')
    expect(trackers.map((each) => [each.prefix, each.title])).toEqual([['BTN', 'Huly'], ['BTNGH', 'GitHub']])
    expect(promptLines(trackers, 'BTN')).toEqual([
      'trackers: BTN — Huly (this task), BTNGH — GitHub',
      'BTN chain: into it — Ready; skip — Manual; question — Question; bug — none; milestones v1; priority: yes; estimate: no; attachments: no',
      'BTN labels, picked by their meaning (none fits — no label): Manual, Question',
      'BTNGH chain: into it — Backlog; skip — Manual; question — Question; bug — none; priority: yes; estimate: no; attachments: no',
      'BTNGH labels, picked by their meaning (none fits — no label): Manual, Question',
    ])
  })

  it('names the machines after the trackers, and not alone when no tracker was read (BTN-2512)', async () => {
    const machines = 'machines: Desk-PC (Windows), home-server (Linux)'
    const trackers = await promptTrackers(context(), 'p1')
    expect(promptLines(trackers, 'BTN', machines)).toEqual([...promptLines(trackers, 'BTN'), machines])
    expect(promptLines([], 'BTN', machines)).toEqual([])
  })

  it('offers new labels only where the project allows them and the tracker can make one (BTN-2279)', async () => {
    const offers = async (createLabel: boolean, allowed: boolean) => {
      const tracker = { vocabulary: async () => VOCABULARY, editor: createLabel ? { createLabel: async () => '' } : {} } as unknown as Tracker
      const base = context() as object
      const trackers = await promptTrackers({ ...base, configStore: { current: { feeds: {}, settings: { p1: { sessionLabels: allowed } } } }, linkOf: () => ({ aside: (call: (each: Tracker) => unknown) => call(tracker) }) } as never, 'p1')
      return trackers[0]!.terms!.newLabels
    }
    expect([await offers(true, true), await offers(true, false), await offers(false, true)]).toEqual([true, false, false])
  })

  it('a tracker that does not answer gets no line instead of holding the prompt, and the log says whose line is left out (EKR-106)', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const trackers = await promptTrackers(context(['p1']), 'p1')
    expect(trackers[0]!.terms).toBeNull()
    expect(errors).toHaveBeenCalledWith('prompt: the BTN chain line is left out: down')
    errors.mockRestore()
    expect(promptLines(trackers, 'BTN')).toEqual([
      'trackers: BTN — Huly (this task), BTNGH — GitHub',
      'BTNGH chain: into it — Backlog; skip — Manual; question — Question; bug — none; priority: yes; estimate: no; attachments: no',
      'BTNGH labels, picked by their meaning (none fits — no label): Manual, Question',
    ])
  })
})
