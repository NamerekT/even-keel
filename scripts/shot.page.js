// Runs in the page (an init script of scripts/shot.ts), plain JS so that tsx does not wrap its functions in __name.
window.__shot = {
  label(el) {
    const classes = [...el.classList].slice(0, 2).map((c) => '.' + c).join('')
    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
    return el.tagName.toLowerCase() + classes + (text ? ' "' + (text.length > 40 ? text.slice(0, 40) + '…' : text) + '"' : '')
  },
  capped: (lines, limit) => lines.length > limit ? [...lines.slice(0, limit), '+' + (lines.length - limit) + ' more'] : lines,
  audit(root, limit) {
    const label = this.label
    const shown = (el) => {
      const style = getComputedStyle(el)
      return el.getClientRects().length > 0 && style.visibility !== 'hidden' && style.display !== 'contents'
    }
    // An SVG's shapes overlap by design, and a box of 1 px or less is the visually hidden pattern.
    const all = [root, ...root.querySelectorAll('*')].filter((el) => shown(el) && !(el instanceof SVGElement && el.ownerSVGElement))
    const SLACK = 2
    const spill = []
    const cut = []
    for (const el of all) {
      const style = getComputedStyle(el)
      const wide = el.scrollWidth - el.clientWidth
      const tall = el.scrollHeight - el.clientHeight
      if (el.clientWidth <= 1 || el.clientHeight <= 1) continue
      if (wide <= SLACK && tall <= SLACK) continue
      const size = (wide > SLACK ? 'w ' + el.scrollWidth + '>' + el.clientWidth : '') +
        (wide > SLACK && tall > SLACK ? ', ' : '') + (tall > SLACK ? 'h ' + el.scrollHeight + '>' + el.clientHeight : '')
      const clips = (axis) => axis === 'hidden' || axis === 'clip'
      if (clips(style.overflowX) || clips(style.overflowY)) {
        cut.push({ el, line: label(el) + ' ' + size + (style.textOverflow === 'ellipsis' ? ' (ellipsis)' : '') })
      } else if (style.overflowX === 'visible' || style.overflowY === 'visible') {
        spill.push({ el, line: label(el) + ' ' + size })
      }
    }
    const deepest = spill.filter((s) => !spill.some((o) => o !== s && s.el.contains(o.el)))
    const overlap = []
    for (const parent of all) {
      if (parent instanceof SVGElement) continue
      const kids = [...parent.children].filter((k) => shown(k) && !['absolute', 'fixed'].includes(getComputedStyle(k).position))
      if (kids.length > 60) continue
      const boxes = kids.map((k) => k.getBoundingClientRect())
      for (let i = 0; i < kids.length; i++) {
        for (let j = i + 1; j < kids.length; j++) {
          const a = boxes[i]
          const b = boxes[j]
          const w = Math.min(a.right, b.right) - Math.max(a.left, b.left)
          const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
          if (w > 1 && h > 1) overlap.push(label(kids[i]) + ' / ' + label(kids[j]) + ' ' + Math.round(w) + '×' + Math.round(h))
        }
      }
    }
    // A native title inside our tip or around it opens over it: two tips at once (EKR-146). A shut Tipped opens nothing.
    const TIP = '.tipped:not([data-off]), .panel__total, .help'
    const double = all
      .filter((el) => el.hasAttribute('title') && el.getAttribute('title') !== '')
      .filter((el) => el.closest(TIP) !== null || el.querySelector(TIP) !== null)
      .map((el) => label(el) + ' title "' + el.getAttribute('title') + '"')
    const box = root.getBoundingClientRect()
    const capped = (lines) => this.capped(lines, limit)
    return {
      box: Math.round(box.width) + '×' + Math.round(box.height) + ' at ' + Math.round(box.left) + ',' + Math.round(box.top),
      spill: capped(deepest.map((s) => s.line)),
      cut: capped(cut.map((c) => c.line)),
      overlap: capped(overlap),
      double: capped(double),
    }
  },
  /**
   * The passive spots of the pressable blocks (`data-press`, web/src/ui/press.ts) where a press never reaches the block's
   * key: a real `click` goes to each element a grid of points meets, and the key's own click is caught before it acts.
   * It scrolls the page and closes tips, so it runs after the shots. `own` is OWN_PRESS of web/src/ui/ownPress.ts.
   */
  dead(root, limit, own) {
    const STEP_X = 8
    const STEP_Y = 4
    const FLOATING = 'dialog, [popover], [role="tooltip"], [role="menu"]'
    const floats = (el) => {
      if (el.closest(FLOATING) !== null) return true
      for (let up = el; up !== null; up = up.parentElement) {
        if (['fixed', 'sticky'].includes(getComputedStyle(up).position)) return true
      }
      return false
    }
    const visibleBox = (block) => {
      let { left, top, right, bottom } = block.getBoundingClientRect()
      for (let up = block.parentElement; up !== null; up = up.parentElement) {
        if (up === document.documentElement || up === document.body || getComputedStyle(up).overflow === 'visible') continue
        const box = up.getBoundingClientRect()
        left = Math.max(left, box.left)
        top = Math.max(top, box.top)
        right = Math.min(right, box.right)
        bottom = Math.min(bottom, box.bottom)
      }
      return { left: Math.max(left, 0), top: Math.max(top, 0), right: Math.min(right, innerWidth), bottom: Math.min(bottom, innerHeight) }
    }
    const reaches = (key, el, x, y) => {
      let reached = false
      const listen = (event) => {
        if (!(event.target instanceof Node) || !key.contains(event.target)) return
        reached = true
        event.preventDefault()
        event.stopImmediatePropagation()
      }
      window.addEventListener('click', listen, true)
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y }))
      window.removeEventListener('click', listen, true)
      return reached
    }
    const lines = []
    let blocks = 0
    for (const block of [root, ...root.querySelectorAll('[data-press]')]) {
      if (!block.hasAttribute('data-press') || block.getClientRects().length === 0) continue
      const key = block.querySelector('[data-press-key]')
      if (key === null) lines.push('no key in ' + this.label(block))
      if (key === null || key.matches(':disabled')) continue
      blocks++
      block.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
      const box = visibleBox(block)
      const met = new Set()
      for (let y = box.top + 2; y < box.bottom - 1; y += STEP_Y) {
        for (let x = box.left + 2; x < box.right - 1; x += STEP_X) {
          const hit = document.elementFromPoint(x, y)
          if (hit === null || met.has(hit)) continue
          met.add(hit)
          // A point outside the block's rounded corner, the key itself, or a control of its own.
          if ((hit !== block && hit.contains(block)) || key.contains(hit)) continue
          const control = hit.closest(own)
          if (control !== null && control !== block && !control.contains(block)) continue
          if (!block.contains(hit)) {
            if (!floats(hit)) lines.push(this.label(hit) + ' covers ' + this.label(block))
          } else if (!reaches(key, hit, x, y)) lines.push(this.label(hit) + ' in ' + this.label(block))
        }
      }
    }
    return { blocks, lines: this.capped(lines, limit) }
  },
}
