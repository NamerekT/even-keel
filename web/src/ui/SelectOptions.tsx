import { Fragment, type HTMLAttributes, type ReactNode, type Ref } from 'react'
import { CheckIcon } from './icons.js'

export interface SelectOption {
  value: string
  label: string
  /** An option remains reachable with the keyboard so its reason can be read. */
  unavailable?: string
  /** Before the label, in the list and in the field. */
  icon?: ReactNode
  /** After the label, in the list and in the field: a note or a mark of the option's state. */
  aside?: ReactNode
  /** More text the search field finds the option by, such as what `aside` shows. */
  keywords?: string
  /** Under the label in the list: what picking it leads to now. The option stays pickable, unlike `unavailable`. */
  note?: string
  /** The options of one key stand together under its head, drawn once and no option itself. */
  group?: { key: string; head: ReactNode }
  /** An action rather than a value ("New…"): at the end of the list under any search, a line above the first. */
  always?: boolean
}

export const optionIdOf = (listId: string, index: number) => `${listId}-${index}`

interface SelectOptionsProps extends HTMLAttributes<HTMLUListElement> {
  ref: Ref<HTMLUListElement>
  id: string
  options: readonly SelectOption[]
  value: string
  active: number
  onPoint: (index: number) => void
  onPick: (index: number) => void
}

/** The rows of a `Select`, the same in the list beside the field and in a phone's sheet. */
export function SelectOptions({ id, options, value, active, onPoint, onPick, ...rest }: SelectOptionsProps) {
  return (
    <ul {...rest} id={id} role="listbox" className="select__options">
      {options.map((option, index) => {
        const before = options[index - 1]
        const reason = option.unavailable ?? option.note
        return (
          <Fragment key={option.value}>
            {option.group !== undefined && option.group.key !== before?.group?.key && (
              <li role="presentation" className="select__group" onMouseDown={(event) => event.preventDefault()}>
                {option.group.head}
              </li>
            )}
            {option.always === true && before !== undefined && before.always !== true && <li role="presentation" className="select__line" />}
            <li
              id={optionIdOf(id, index)}
              role="option"
              className="select__option"
              aria-selected={option.value === value}
              aria-disabled={option.unavailable !== undefined || undefined}
              data-active={index === active}
              // The focus stays on the button or the search field, whose keys drive the list. By the mouse event: WebKit
              // sends no click after a tap whose `pointerdown` was prevented.
              onMouseDown={(event) => event.preventDefault()}
              onPointerMove={() => onPoint(index)}
              onClick={() => onPick(index)}
            >
              {option.icon !== undefined && <span className="select__icon">{option.icon}</span>}
              <span className="select__label">{option.label}{reason !== undefined && <span className="select__reason">{reason}</span>}</span>
              {option.aside}
              {option.value === value && <CheckIcon />}
            </li>
          </Fragment>
        )
      })}
    </ul>
  )
}
