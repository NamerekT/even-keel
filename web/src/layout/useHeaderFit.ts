import { useLayoutEffect, type RefObject } from 'react'
import './headerFit.css'

/** What the wide header gives up, in this order and adding up, until the section links fit beside the right blocks. */
const STEPS = ['keys', 'resets', 'brand', 'gaps', 'short', 'name', 'wrap']

/**
 * Keeps the section links from running under the right blocks (BTN-2702). No window width can tell when that happens:
 * it depends on the language, the fonts, the accounts' names and which blocks there are. So the header is measured.
 */
export function useHeaderFit(ref: RefObject<HTMLDivElement | null>, narrow: boolean): void {
  useLayoutEffect(() => {
    const header = ref.current
    if (header === null || narrow) return
    const fit = () => {
      delete header.dataset.tight
      for (let step = 1; step <= STEPS.length && !fits(header); step++) header.dataset.tight = STEPS.slice(0, step).join(' ')
    }
    // Attributes are not watched: `fit` writes one.
    const content = new MutationObserver(fit)
    content.observe(header, { subtree: true, childList: true, characterData: true })
    window.addEventListener('resize', fit)
    fit()
    return () => {
      content.disconnect()
      window.removeEventListener('resize', fit)
      delete header.dataset.tight
    }
  }, [ref, narrow])
}

/** The links are all inside the nav's box, and the project's key before them is not cut. */
function fits(header: HTMLElement): boolean {
  const nav = header.querySelector<HTMLElement>('.header__nav')!
  const crumb = nav.querySelector<HTMLElement>('.header__crumb')
  const key = crumb?.querySelector<HTMLElement>('.header__crumb-key')
  return nav.scrollWidth <= nav.clientWidth && (!crumb || !key || crumb.clientWidth >= key.offsetWidth)
}
