import { useState, type ReactNode } from 'react'
import { t } from '../i18n/index.js'
import { ConfirmDialog } from '../ui/ConfirmDialog.js'
import { SwitchField } from './settingsParts.js'

/** A switch at the user's own risk: it turns on only through its warning, and off at once. */
export function RiskSwitch({ warning, onChange, children, ...field }: {
  className: string
  label: string
  hint: string
  checked: boolean
  mark?: ReactNode
  warning: { title: string; text: string; confirm: string }
  onChange: (on: boolean) => void
  children?: ReactNode
}) {
  const [asking, setAsking] = useState(false)
  return (
    <>
      <SwitchField {...field} onChange={(on) => (on ? setAsking(true) : onChange(false))}>
        {children}
      </SwitchField>
      {asking && (
        <ConfirmDialog
          title={warning.title}
          question={warning.text}
          confirm={warning.confirm}
          cancel={t.common.cancel}
          busy={false}
          onConfirm={() => {
            onChange(true)
            setAsking(false)
          }}
          onClose={() => setAsking(false)}
        />
      )}
    </>
  )
}
