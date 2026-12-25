import { useEffect, useId, useState } from 'react'
import { FieldHead } from './settingsParts.js'

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

export const browserZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone
export const zoneName = (zone: string): string => zone.replaceAll('_', ' ')

/** `HH:MM`, sent once it is a whole time and the field is left; anything else goes back to the kept one. */
export function TimeField({ label, hint, value, disabled = false, onChange }: { label: string; hint?: string; value: string; disabled?: boolean; onChange: (value: string) => void }) {
  const id = useId()
  const [typed, setTyped] = useState(value)
  useEffect(() => setTyped(value), [value])
  const leave = () => {
    if (TIME.test(typed) && typed !== value) onChange(typed)
    else setTyped(value)
  }
  return (
    <div className="settings__field">
      <FieldHead label={label} hint={hint} htmlFor={id} />
      <input
        id={id}
        className="settings__text settings__number"
        inputMode="numeric"
        autoComplete="off"
        maxLength={5}
        placeholder="23:00"
        value={typed}
        disabled={disabled}
        aria-invalid={!TIME.test(typed)}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={leave}
        onKeyDown={(event) => {
          if (event.key === 'Enter') leave()
        }}
      />
    </div>
  )
}
