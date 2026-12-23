import { t } from '../i18n/index.js'
import { TextIcon } from '../ui/icons.js'
import './descriptionsSwitch.css'

/** The "Search descriptions" switch at a search field's right end (BTN-2096); `title` where no tip stands around it. */
export function DescriptionsSwitch({ on, onChange, title }: { on: boolean; onChange: (on: boolean) => void; title?: string }) {
  return (
    <button
      type="button"
      className="search__switch"
      aria-pressed={on}
      aria-label={t.search.descriptions}
      title={title}
      // The field keeps its focus, and a phone its keyboard.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onChange(!on)}
    >
      <TextIcon />
    </button>
  )
}
