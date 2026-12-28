import { Tipped } from './Tipped.js'
import './colorPicker.css'

export interface Swatch {
  /** What `onSwatch` gets back. */
  key: string
  /** Any CSS colour: a hex, or a token of the theme. */
  fill: string
  label: string
  picked: boolean
}

/**
 * A colour out of a palette or an own one (BTN-1272, BTN-2668): the swatches, the system's picker and, while there is a
 * choice to drop (`onPalette`), the way back to the palette.
 */
export function ColorPicker({ id, texts, swatches, value, own, disabled, onSwatch, onOwn, onPalette }: {
  id: string
  /** Each page keeps its own wording: the picker's name, the way back and what it does. */
  texts: { own: string; palette: string; paletteHint: string }
  swatches: readonly Swatch[]
  /** The colour the picker shows and opens on, `#rrggbb`. */
  value: string
  /** The picked colour is none of the swatches: the picker is marked as the chosen one. */
  own: boolean
  disabled?: boolean
  onSwatch: (key: string) => void
  onOwn: (color: string) => void
  onPalette?: () => void
}) {
  return (
    <span className="color-picker">
      {swatches.map((swatch) => (
        <button
          key={swatch.key}
          type="button"
          className="color-picker__swatch"
          style={{ background: swatch.fill }}
          aria-label={swatch.label}
          aria-pressed={swatch.picked}
          disabled={disabled}
          onClick={() => onSwatch(swatch.key)}
        />
      ))}
      <Tipped tip={texts.own} inline>
        <input
          id={id}
          className={own ? 'color-picker__own color-picker__own--on' : 'color-picker__own'}
          type="color"
          value={value}
          aria-label={texts.own}
          disabled={disabled}
          onChange={(event) => onOwn(event.target.value)}
        />
      </Tipped>
      {onPalette !== undefined && (
        <Tipped tip={texts.paletteHint} inline>
          <button type="button" className="button button--small" disabled={disabled} onClick={onPalette}>
            {texts.palette}
          </button>
        </Tipped>
      )}
    </span>
  )
}
