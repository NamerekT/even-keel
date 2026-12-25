import { DEFAULT_RISKY } from '../../../src/browser/risky.js'
import { notice } from '../../../src/notice/notice.js'
import type { EvenKeelState } from '../../../src/state.js'
import { DEFAULT_HIDDEN_SKILLS } from '../../../src/tools/settings.js'

const LONG_NAME = 'a-skill-of-the-documentation-and-integration-project-with-a-deliberately-long-name'

/** `?askForeign=on` — a foreign site waits for a yes in the sessions' browser (BTN-2447), and a project shows the sites it opens. */
export const withAskForeign = (state: EvenKeelState): EvenKeelState => ({ ...state, config: { ...state.config, shared: { ...state.config.shared, browserAskForeign: true } } })

/** `?lists=none|long|refused` — the list fields of the settings, shown as tags (BTN-2357): empty; as long as they come, with own values and a long one; the host names refused. */
export function withFakeLists(state: EvenKeelState, mode: string): EvenKeelState {
  const { shared, projects } = state.config
  const abc = projects.ABC!
  const lists = (hiddenSkills: string[], browserRisky: string[], browser: NonNullable<typeof abc.browser>) => ({
    ...state,
    config: { ...state.config, shared: { ...shared, hiddenSkills, browserRisky }, projects: { ...projects, ABC: { ...abc, browser } } },
  })
  if (mode === 'none') return lists([], [], { own: [], allowed: [] })
  if (mode === 'long') {
    const sites = Array.from({ length: 24 }, (_, at) => `docs-${at + 1}.example.org`)
    return lists([LONG_NAME, ...DEFAULT_HIDDEN_SKILLS], ['approve', 'archive', ...DEFAULT_RISKY], { own: ['staging.example.com:8080'], allowed: sites })
  }
  if (mode !== 'refused') return state
  const allowedHosts = ['pult.example.com', 'my page', 'box.example.com']
  return { ...state, configError: notice('config.allowedHosts', {}), config: { ...state.config, shared: { ...shared, allowedHosts } } }
}
