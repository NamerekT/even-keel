// The first script of a mock's frame, before the page's own (scripts/mock-build.ts).
{
  // A mock opened from an address of the hub must neither read nor change what this browser keeps for the real page.
  const memory = () => {
    const kept = new Map([['even-keel.theme', 'dark']])
    return {
      getItem: (key) => kept.get(String(key)) ?? null,
      setItem: (key, value) => void kept.set(String(key), String(value)),
      removeItem: (key) => void kept.delete(String(key)),
      clear: () => kept.clear(),
      key: (index) => [...kept.keys()][index] ?? null,
      get length() { return kept.size },
    }
  }
  for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(window, name, { value: memory() })

  // The page's own links go through the router in memory; any other would open the mock inside the mock, or a site.
  // `about:srcdoc` is the bar changing what the frame shows.
  window.navigation?.addEventListener('navigate', (event) => {
    const { url, sameDocument } = event.destination
    if (event.cancelable && url !== 'about:srcdoc' && (event.hashChange || !sameDocument)) event.preventDefault()
  })
}
