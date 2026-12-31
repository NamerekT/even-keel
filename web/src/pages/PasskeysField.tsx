import { useEffect, useState } from 'react'
import { appThat } from '../desktop/app.js'
import { t } from '../i18n/index.js'
import { SwitchField } from './settingsParts.js'

/** Whether the app holds back the window of a passkey, a setting of the app's computer and not of the hub: only the app shows it. */
export function PasskeysField() {
  const app = appThat('passkeys', window.evenKeelApp)?.passkeys
  const [held, setHeld] = useState<boolean | null>(null)
  useEffect(() => void app?.held().then(setHeld), [app])
  if (app === undefined || held === null) return null
  return <SwitchField className="settings__field" label={t.shared.holdPasskeys} hint={t.shared.holdPasskeysHint} checked={held} onChange={(on) => void app.hold(on).then(setHeld)} />
}
