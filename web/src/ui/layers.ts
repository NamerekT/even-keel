/**
 * Whether a press or a key at `target` belongs to a layer opened over `layer` (BTN-2027): an open `<dialog>` that does
 * not hold it. A modal under the layer is inert and gets no press, so such a dialog can only be above. A popover, a menu
 * or a panel listening on `document` for a press outside or for Escape leaves such an event alone: only the top layer
 * closes, the one the dialog's own backdrop or `cancel` closes.
 */
export function fromLayerAbove(layer: Element | null, target: EventTarget | null): boolean {
  const dialog = target instanceof Element ? target.closest('dialog[open]') : null
  return dialog !== null && (layer === null || !dialog.contains(layer))
}
