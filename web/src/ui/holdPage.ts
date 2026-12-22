/**
 * The browser's scroll anchoring would follow the row or card that moved and throw the page with it; it is off only while
 * the new order is laid out, so what appears above the list later still leaves it in place.
 */
export function holdPage(container: HTMLElement) {
  container.style.overflowAnchor = 'none'
  requestAnimationFrame(() => requestAnimationFrame(() => (container.style.overflowAnchor = '')))
}
