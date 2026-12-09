import { say, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { useOptimistic } from '../live/useOptimistic.js'
import { Switch } from '../pages/settingsParts.js'
import { MoonIcon } from '../ui/icons.js'
import '../pages/settings.css'

/**
 * Unattended mode one press away, right under the theme in the gear's menu and the burger's sheet (BTN-1883): the same
 * command as its switch in Settings → Chain. The whole row presses the switch; it shows the press at once (`useOptimistic`).
 */
export function UnattendedRow() {
  const { state } = useLive()
  const { send, failure } = useCommand()
  const unattended = useOptimistic<boolean>(state === null ? {} : { on: state.unattended }, (_, on) => send('chain/unattended', { on }))
  if (state === null) return null

  return (
    <div className="gear__night">
      <label className="gear__night-row">
        <span className="gear__night-words">
          <span className="gear__night-name">
            {t.status.unattended}
            <MoonIcon />
          </span>
          <span className="gear__night-sub">{t.status.unattendedSub}</span>
        </span>
        <Switch checked={unattended.shown('on', state.unattended)} busy={unattended.busy('on')} onChange={(on) => unattended.set('on', on)} />
      </label>
      {failure !== null && <p className="notice notice--error gear__night-error">{say(failure)}</p>}
    </div>
  )
}
