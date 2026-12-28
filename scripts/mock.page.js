// Runs in the mock's frame (an init script of scripts/mock-check.ts), plain JS so that tsx does not wrap its functions in __name.
window.__mock = {
  /** Two frames for React, then every animation that ends is at its end. */
  async settle() {
    const frame = () => new Promise((done) => requestAnimationFrame(done))
    await frame()
    await frame()
    for (const animation of document.getAnimations()) if (animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish()
    await frame()
  },

  /** What is wrong in this position, and where each control stands. With `data-mock` in the page only what is in it. */
  look() {
    const marked = [...document.querySelectorAll('[data-mock]')]
    const all = [...new Set((marked.length > 0 ? marked : [document.body]).flatMap((scope) => [scope, ...scope.querySelectorAll('*')]))]
      .filter((element) => !element.closest('script, style') && element.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
    const problems = new Set()
    const styles = new Map()
    const styleOf = (element) => {
      if (!styles.has(element)) styles.set(element, getComputedStyle(element))
      return styles.get(element)
    }
    const name = (element) => {
      const text = (element.getAttribute('aria-label') || element.textContent || element.labels?.[0]?.textContent || element.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ').slice(0, 30)
      // `_r_1_` is an id React made up.
      const tag = element.localName + (/^[a-z]/i.test(element.id) ? `#${element.id}` : typeof element.className === 'string' && element.classList[0] ? `.${element.classList[0]}` : '')
      return `${tag} "${text}"`
    }
    const ownTexts = (element) => [...element.childNodes].filter((node) => node.nodeType === 3 && node.data.trim())
    const textEdge = (element) => Math.max(...ownTexts(element).map((node) => {
      const range = document.createRange()
      range.selectNodeContents(node)
      return range.getBoundingClientRect().right
    }))

    const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    const colors = new Map()
    const rgba = (color) => {
      if (!colors.has(color)) {
        pen.clearRect(0, 0, 1, 1)
        pen.fillStyle = color
        pen.fillRect(0, 0, 1, 1)
        const [red, green, blue, alpha] = pen.getImageData(0, 0, 1, 1).data
        colors.set(color, [red, green, blue, alpha / 255])
      }
      return colors.get(color)
    }
    const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1)
    // null: a picture or a gradient is behind the text, and no single colour answers for it.
    const behind = (element) => {
      const layers = []
      for (let up = element; up; up = up.parentElement) {
        const style = styleOf(up)
        if (style.backgroundImage !== 'none') return null
        const color = rgba(style.backgroundColor)
        if (color[3] > 0) layers.push(color)
        if (color[3] === 1) break
      }
      return layers.reduceRight((under, top) => over(top, under), [255, 255, 255, 1])
    }
    const channel = (value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4)
    const light = (color) => 0.2126 * channel(color[0]) + 0.7152 * channel(color[1]) + 0.0722 * channel(color[2])
    const contrast = (element) => {
      const under = behind(element)
      if (!under) return Infinity
      const [dim, bright] = [light(over(rgba(styleOf(element).color), under)), light(under)].sort((a, b) => a - b)
      return (bright + 0.05) / (dim + 0.05)
    }

    /** The part of a line of text its scrolling and clipping parents leave in sight. */
    const seen = (element, line) => {
      const box = { left: line.left, right: line.right, top: line.top, bottom: line.bottom }
      for (let up = element; up; up = up.parentElement) {
        const style = styleOf(up)
        if (style.overflowX === 'visible' && style.overflowY === 'visible') continue
        const edge = up.getBoundingClientRect()
        box.left = Math.max(box.left, edge.left)
        box.right = Math.min(box.right, edge.right)
        box.top = Math.max(box.top, edge.top)
        box.bottom = Math.min(box.bottom, edge.bottom)
      }
      return { ...box, width: box.right - box.left, height: box.bottom - box.top }
    }
    const lines = all.filter((element) => rgba(styleOf(element).color)[3] > 0.1).flatMap((element) => ownTexts(element).flatMap((node) => {
      const range = document.createRange()
      range.selectNodeContents(node)
      return [...range.getClientRects()].map((line) => ({ element, box: seen(element, line) })).filter(({ box }) => box.width > 3 && box.height > 3)
    }))
    // A menu or a dialog with a background of its own covers what is under it on purpose.
    const covered = (upper, lower) => {
      for (let up = upper; up && !up.contains(lower); up = up.parentElement) {
        if (rgba(styleOf(up).backgroundColor)[3] > 0.9 || styleOf(up).backgroundImage !== 'none') return true
      }
      return false
    }
    lines.forEach((one, i) => {
      for (const other of lines.slice(i + 1)) {
        const across = Math.min(one.box.right, other.box.right) - Math.max(one.box.left, other.box.left)
        const down = Math.min(one.box.bottom, other.box.bottom) - Math.max(one.box.top, other.box.top)
        if (across <= 3 || down <= 0.4 * Math.min(one.box.height, other.box.height)) continue
        if (one.element === other.element || one.element.textContent === other.element.textContent) continue
        if (!covered(one.element, other.element) && !covered(other.element, one.element)) problems.add(`text lies over text: ${name(one.element)} and ${name(other.element)}`)
      }
    })

    for (const element of all) {
      const style = styleOf(element)
      const box = element.getBoundingClientRect()
      const own = ownTexts(element).length > 0
      const wide = element.scrollWidth > element.clientWidth + 1
      const tall = element.scrollHeight > element.clientHeight + 1
      // A box of 1 px is the visually hidden pattern.
      const drawn = box.width > 2 && box.height > 2
      if ((own || element.matches('input, textarea, select')) && drawn && !element.closest(':disabled') && !/text/.test(style.backgroundClip) && contrast(element) < 3) {
        problems.add(`text is hard to tell from its background, ${contrast(element).toFixed(1)}:1: ${name(element)}`)
      }
      if (element.placeholder && !element.value) {
        pen.font = style.font
        if (pen.measureText(element.placeholder).width > element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) + 1) problems.add(`the hint does not fit its field: ${name(element)}`)
      }
      if (own && style.display !== 'inline' && drawn) {
        const cut = (wide && /hidden|clip/.test(style.overflowX)) || (tall && /hidden|clip/.test(style.overflowY))
        if (cut && !element.closest('[title], .tipped')) problems.add(`text is cut and has no tip with the whole of it: ${name(element)}`)
        if (style.overflowX === 'visible' && textEdge(element) > box.right + 1) problems.add(`text sticks out of its box: ${name(element)}`)
      }
      if (box.width && (box.right > innerWidth + 1 || box.left < -1)) {
        let held = false
        for (let up = element.parentElement; up && up !== document.body; up = up.parentElement) if (styleOf(up).overflowX !== 'visible') held = true
        if (!held) problems.add(`stands past the side of the screen: ${name(element)}`)
      }
    }

    // A dialog or a sheet over most of the screen is meant to hide what is under it, as a modal window is.
    const underSheet = (element, hit) => {
      if (document.querySelector('dialog:modal') && !element.closest('dialog:modal')) return true
      for (let up = hit; up; up = up.parentElement) {
        if (up.contains(element)) return false
        const box = up.getBoundingClientRect()
        if (styleOf(up).position === 'fixed' && box.width * box.height > innerWidth * innerHeight / 2) return true
      }
      return false
    }
    const controls = all.filter((element) => element.matches('a[href], button, input, select, textarea, summary, [role=button], [tabindex="0"]') && element.getClientRects().length > 0)
    const places = controls.map((element) => {
      const box = element.getBoundingClientRect()
      return { key: name(element), x: Math.round(box.x), y: Math.round(box.y) }
    })
    for (const element of controls) {
      element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
      const box = element.getBoundingClientRect()
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
      if (underSheet(element, hit)) continue
      const reached = hit && (element.contains(hit) || (hit.contains(element) && hit.closest('label')) || element.labels?.[0]?.contains(hit))
      if (!reached) problems.add(`cannot be reached: ${name(element)}, ${hit ? `under ${name(hit)}` : 'outside the screen'}`)
    }
    scrollTo(0, 0)
    return { problems: [...problems], places }
  },
}
