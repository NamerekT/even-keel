import { NavLink } from 'react-router'
import { t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { useLeaksCount } from './useLeaks.js'

/** "Leaks" of the header and the phone's menu, with the count of findings over the norm (BTN-2029). */
export function LeaksLink({ className }: { className: string }) {
  const { state } = useLive()
  const count = useLeaksCount(state)
  return (
    <NavLink to="/leaks" className={className}>
      {t.leaks.nav}
      {count !== null && count > 0 && (
        <span className="log-count" aria-label={t.leaks.navCount(count)}>
          {count}
        </span>
      )}
    </NavLink>
  )
}
