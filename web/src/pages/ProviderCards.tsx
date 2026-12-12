import type { ReactNode } from 'react'
import { AgentIcon } from '../layout/accountParts.js'
import { FieldHead } from './settingsParts.js'
import { providerName } from './settingsRun.js'
import './providerCards.css'

/** The settings of each agent's CLI, a card an agent: they hold whichever agent the launch by default is on. */
export function ProviderCards({ columns, providers, cell, cellMark }: {
  columns: readonly { key: string; label: string; hint: string }[]
  providers: readonly string[]
  cell: (column: string, provider: string) => ReactNode | null
  /** The draft's mark of a cell, in its column's head. */
  cellMark: (column: string, provider: string) => ReactNode
}) {
  return (
    <div className="provider-cards">
      {providers.map((provider) => (
        <div key={provider} className="provider-card">
          <span className="provider-card__name">
            <AgentIcon agent={provider} />
            {providerName(provider)}
          </span>
          <div className="provider-card__fields">
            {columns.map((column) => {
              const control = cell(column.key, provider)
              return control === null ? null : (
                <div key={column.key} className="provider-card__field settings__help-scope">
                  <FieldHead label={column.label} hint={column.hint} mark={cellMark(column.key, provider)} />
                  {control}
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}
