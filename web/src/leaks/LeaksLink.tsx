import { NavLink } from 'react-router'
import { t } from '../i18n/index.js'

/** "Leaks" of the header and the phone's menu. */
export function LeaksLink({ className }: { className: string }) {
  return (
    <NavLink to="/leaks" className={className}>
      {t.leaks.nav}
    </NavLink>
  )
}
