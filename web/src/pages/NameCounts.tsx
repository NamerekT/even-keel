import type { ReactNode } from 'react'
import './componentList.css'

interface Props {
  name: ReactNode
  open: { label: string; value: ReactNode }
  total: { label: string; value: ReactNode }
  /** Lines of their own under the name. */
  children?: ReactNode
}

/** A narrow row of the components or the labels: the name with the two counts beside it, the rest under them. */
export function NameCounts({ name, open, total, children }: Props) {
  return (
    <div className="component-list__line">
      {name}
      <dl className="component-list__counts">
        {[open, total].map(({ label, value }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {children}
    </div>
  )
}
