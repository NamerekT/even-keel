// The button of the click being handled. Not a switch: it answers with its own value, and `useOptimistic` keeps its
// `aria-busy` while that value is still on its way (BTN-2063).
let pressed: HTMLButtonElement | null = null

if (typeof document !== 'undefined') {
  document.addEventListener(
    'click',
    (event) => {
      const button = event.target instanceof Element ? event.target.closest('button') : null
      pressed = button?.getAttribute('role') === 'switch' ? null : button
      setTimeout(() => (pressed = null))
    },
    true,
  )
}

interface Mark {
  count: number
  watch: MutationObserver
  /** The render set the attribute too, so it is the render's to remove. */
  rendered: boolean
}

const marks = new WeakMap<HTMLButtonElement, Mark>()

function hold(button: HTMLButtonElement): void {
  const mark = marks.get(button)
  if (mark !== undefined) {
    mark.count++
    return
  }
  if (button.getAttribute('aria-busy') === 'true') return
  button.setAttribute('aria-busy', 'true')
  const made: Mark = { count: 1, rendered: false, watch: new MutationObserver(() => (made.rendered = true)) }
  made.watch.observe(button, { attributes: true, attributeFilter: ['aria-busy'] })
  marks.set(button, made)
}

function release(button: HTMLButtonElement): void {
  const mark = marks.get(button)
  if (mark === undefined || --mark.count > 0) return
  marks.delete(button)
  const rendered = mark.rendered || mark.watch.takeRecords().length > 0
  mark.watch.disconnect()
  if (!rendered) button.removeAttribute('aria-busy')
}

/**
 * Runs `work` with the button of the click being handled marked `aria-busy`, so of the buttons one `busy` locks only
 * the pressed one spins. Call it straight from the press: after an `await` there is no pressed button any more. Work of
 * several steps is wrapped whole, or the mark goes after its first step. A mark the render itself holds
 * (`aria-busy={…}`) stays until the render drops it.
 */
export async function whilePressed<T>(work: () => Promise<T>): Promise<T> {
  const button = pressed
  if (button === null) return work()
  hold(button)
  try {
    return await work()
  } finally {
    release(button)
  }
}
