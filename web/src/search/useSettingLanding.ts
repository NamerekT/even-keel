import { useEffect } from 'react'
import { matchPath, useLocation, useNavigate } from 'react-router'
import type { EvenKeelState } from '../../../src/state.js'
import { openTab, projectScope, SETTINGS_HASH, SHARED_SCOPE, SHARED_SETTINGS } from '../pages/settingsStore.js'
import { projectOfPath } from '../projectLookup.js'
import { land, startAtTop } from './jump.js'
import { PROJECT_ENTRIES, SETTING_PARAM, settingField, SHARED_ENTRIES } from './settings.js'

/**
 * A setting's address, `?setting=<id>` on `/settings` or on a project's page (BTN-2087), opens the settings there on the
 * field's tab and lands on the field; the parameter then leaves the address, so a reload keeps the page and not the jump.
 */
export function useSettingLanding(state: EvenKeelState) {
  const location = useLocation()
  const navigate = useNavigate()
  const asked = new URLSearchParams(location.search).get(SETTING_PARAM)
  useEffect(() => {
    if (asked === null) return
    const params = new URLSearchParams(location.search)
    params.delete(SETTING_PARAM)
    const rest = params.toString()
    const search = rest === '' ? '' : `?${rest}`
    if (location.pathname === '/settings') {
      const entry = SHARED_ENTRIES.find((each) => each.id === asked)
      navigate({ pathname: location.pathname, search, hash: location.hash }, { replace: true })
      if (entry === undefined) return startAtTop()
      openTab(SHARED_SCOPE, entry.group)
      void land(() => settingField('.settings-page', entry.label()))
      return
    }
    const param = matchPath('/p/:id', location.pathname)?.params.id
    if (param === undefined) return
    const { project } = projectOfPath(state, param)
    // The shared tabs even with a machine picked in the header, whose view would show that machine's panel instead.
    navigate({ pathname: location.pathname, search, hash: SETTINGS_HASH }, { replace: true, state: SHARED_SETTINGS })
    const entry = PROJECT_ENTRIES.find((each) => each.id === asked)
    if (entry === undefined || !state.projects.includes(project)) return startAtTop()
    openTab(projectScope(project), entry.group)
    void land(() => settingField('.panel.settings', entry.label()))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, location.key])
}
