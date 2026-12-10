// While Rekoto is recording, secret fields are covered on the page (so the capture
// cannot show what you type). A capture-excluded peek chip in the desktop app shows
// the live value to you. When recording ends, the page returns to normal immediately.
;(() => {
  if (window.__RekotoContent) return
  window.__RekotoContent = true
  const api = globalThis.browser ?? globalThis.chrome

  const SECRET_SELECTOR = [
    'input[type="password"]',
    'input[data-lc-secret]',
    'input[autocomplete~="current-password"]',
    'input[autocomplete~="new-password"]',
    'input[autocomplete~="one-time-code"]',
    'input[autocomplete~="one-time-code" i]',
    'input[autocomplete~="cc-number"]',
    'input[autocomplete~="cc-csc"]',
    'input[name*="password" i]',
    'input[id*="password" i]',
    'input[name*="passwd" i]',
    'input[autocomplete="otp"]'
  ].join(',')

  // Improved vs the old hatch: discs + visible caret so typing still feels responsive.
  const CSS = `
html.lc-mask :is(${SECRET_SELECTOR}) {
  color: transparent !important;
  -webkit-text-fill-color: transparent !important;
  text-shadow: none !important;
  caret-color: #ffc400 !important;
  -webkit-text-security: disc !important;
  background-color: #2f2f2f !important;
  background-image: none !important;
  border-color: #555 !important;
}
html.lc-mask :is(${SECRET_SELECTOR})::selection { background: rgba(255,196,0,.25) !important; color: transparent !important; }
html.lc-mask :is(${SECRET_SELECTOR})::placeholder { color: transparent !important; }
html.lc-mask :is(${SECRET_SELECTOR}):-webkit-autofill {
  -webkit-text-fill-color: transparent !important;
  transition: background-color 99999s ease-out;
  box-shadow: 0 0 0 1000px #2f2f2f inset !important;
}
html.lc-mask [data-lastpass-icon-root],
html.lc-mask [data-dashlane-root],
html.lc-mask [data-bwfilled],
html.lc-mask iframe[src*="chrome-extension://"] { opacity: 0 !important; pointer-events: none !important; }
`

  let styleEl = null
  let masked = false
  let peekEl = null
  let peekTimer = 0

  const tag = (root) => {
    if (!root || !root.querySelectorAll) return
    root.querySelectorAll('input[type="password"]').forEach((el) => {
      el.setAttribute('data-lc-secret', '')
      bindPeek(el)
    })
    root.querySelectorAll(SECRET_SELECTOR).forEach((el) => bindPeek(el))
  }

  const observer = new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'attributes' && m.target instanceof HTMLInputElement && m.target.type === 'password') {
        m.target.setAttribute('data-lc-secret', '')
        bindPeek(m.target)
      }
      for (const n of m.addedNodes) {
        if (n instanceof HTMLInputElement && n.type === 'password') {
          n.setAttribute('data-lc-secret', '')
          bindPeek(n)
        } else if (n.nodeType === 1) tag(n)
      }
    }
  })

  function setMask(on) {
    masked = !!on
    if (masked && !styleEl) {
      styleEl = document.createElement('style')
      styleEl.id = 'lc-mask-style'
      styleEl.textContent = CSS
      ;(document.head || document.documentElement).appendChild(styleEl)
    }
    document.documentElement.classList.toggle('lc-mask', masked)
    if (!masked) {
      clearPeek()
      styleEl?.remove()
      styleEl = null
    }
  }

  function clearLiveMask() {
    masked = false
    document.documentElement.classList.remove('lc-mask')
    document.getElementById('lc-mask-style')?.remove()
    styleEl = null
    clearPeek()
  }

  function clearPeek() {
    peekEl = null
    window.clearTimeout(peekTimer)
    try {
      api.runtime.sendMessage({ type: 'secret-peek', value: null }).catch(() => {})
    } catch (_) {
      /* ignore */
    }
  }

  function sendPeek(el) {
    if (!masked || !(el instanceof HTMLInputElement)) return
    const r = el.getBoundingClientRect()
    if (r.width < 2 || r.height < 2) return
    try {
      api.runtime.sendMessage({
        type: 'secret-peek',
        value: el.value,
        screenX: window.screenX + r.left,
        screenY: window.screenY + r.top,
        w: r.width,
        h: r.height,
        dpr: window.devicePixelRatio || 1
      }).catch(() => {})
    } catch (_) {
      /* ignore */
    }
  }

  const bound = new WeakSet()
  function bindPeek(el) {
    if (!(el instanceof HTMLInputElement) || bound.has(el)) return
    bound.add(el)
    el.addEventListener('focus', () => {
      peekEl = el
      sendPeek(el)
    })
    el.addEventListener('input', () => {
      if (peekEl === el) sendPeek(el)
    })
    el.addEventListener('blur', () => {
      if (peekEl === el) {
        peekEl = null
        // Small delay so focus moving between secret fields does not flicker the chip off.
        peekTimer = window.setTimeout(() => {
          if (!peekEl) clearPeek()
        }, 120)
      }
    })
  }

  function collectSecrets() {
    const out = []
    const seen = new Set()
    const add = (root) => {
      if (!root?.querySelectorAll) return
      for (const el of root.querySelectorAll(SECRET_SELECTOR)) {
        if (seen.has(el)) continue
        seen.add(el)
        if (!(el instanceof Element)) continue
        const r = el.getBoundingClientRect()
        if (r.width < 2 || r.height < 2) continue
        if (r.bottom < 0 || r.right < 0 || r.top > window.innerHeight || r.left > window.innerWidth) continue
        const style = getComputedStyle(el)
        if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) continue
        out.push({
          x: Math.max(0, r.left),
          y: Math.max(0, r.top),
          w: Math.min(window.innerWidth, r.right) - Math.max(0, r.left),
          h: Math.min(window.innerHeight, r.bottom) - Math.max(0, r.top)
        })
      }
      for (const frame of root.querySelectorAll('iframe')) {
        try {
          if (frame.contentDocument) add(frame.contentDocument)
        } catch (_) {
          /* cross-origin */
        }
      }
    }
    add(document)
    return out.filter((r) => r.w >= 2 && r.h >= 2).slice(0, 40)
  }

  const start = () => {
    tag(document)
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['type'] })
  }
  if (document.documentElement) start()
  else document.addEventListener('DOMContentLoaded', start, { once: true })

  api.storage.local.get(['lcMask', 'lcAlwaysMask']).then((v) => setMask(!!(v.lcMask || v.lcAlwaysMask))).catch(() => {})
  api.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return
    if ('lcMask' in changes || 'lcAlwaysMask' in changes) {
      api.storage.local.get(['lcMask', 'lcAlwaysMask']).then((v) => setMask(!!(v.lcMask || v.lcAlwaysMask)))
    }
  })

  // ---------- screenshot helpers ----------

  const frames = (n = 2) => new Promise((r) => { const step = () => (n-- <= 0 ? r() : requestAnimationFrame(step)); requestAnimationFrame(step) })
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

  function selectArea(label) {
    return new Promise((resolve) => {
      const host = document.createElement('div')
      host.setAttribute('data-rekoto-overlay', '')
      const root = host.attachShadow({ mode: 'closed' })
      root.innerHTML = `
        <style>
          .layer { position: fixed; inset: 0; z-index: 2147483647; cursor: crosshair; background: rgba(0,0,0,.35); }
          .box { position: fixed; border: 2px solid #ffc400; box-shadow: 0 0 0 9999px rgba(0,0,0,.45); background: transparent; display: none; }
          .hint { position: fixed; top: 16px; left: 50%; transform: translateX(-50%); background: #141414; color: #fff;
                  font: 600 13px/1 system-ui, 'Segoe UI', sans-serif; padding: 10px 16px; border-radius: 999px; pointer-events: none; }
          .hint b { color: #ffc400; }
          .size { position: fixed; background: #ffc400; color: #141414; font: 700 11px/1 system-ui, sans-serif; padding: 4px 7px; border-radius: 6px; display: none; pointer-events: none; }
        </style>
        <div class="layer"><div class="box"></div><div class="size"></div><div class="hint">${label} · <b>Esc</b> to cancel</div></div>`
      const layer = root.querySelector('.layer')
      const box = root.querySelector('.box')
      const size = root.querySelector('.size')
      let startPt = null
      const rectFrom = (e) => {
        const x = Math.min(startPt.x, e.clientX), y = Math.min(startPt.y, e.clientY)
        return { x, y, w: Math.abs(e.clientX - startPt.x), h: Math.abs(e.clientY - startPt.y) }
      }
      const finish = async (result) => {
        window.removeEventListener('keydown', onKey, true)
        host.remove()
        await frames(2)
        await sleep(30)
        resolve(result)
      }
      const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); finish({ cancel: true }) } }
      layer.addEventListener('mousedown', (e) => {
        e.preventDefault()
        startPt = { x: e.clientX, y: e.clientY }
        layer.style.background = 'transparent'
        box.style.display = 'block'
      })
      layer.addEventListener('mousemove', (e) => {
        if (!startPt) return
        const r = rectFrom(e)
        Object.assign(box.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' })
        Object.assign(size.style, { display: 'block', left: r.x + 'px', top: Math.max(0, r.y - 24) + 'px' })
        size.textContent = `${Math.round(r.w)} × ${Math.round(r.h)}`
      })
      layer.addEventListener('mouseup', (e) => {
        if (!startPt) return
        const r = rectFrom(e)
        if (r.w < 6 || r.h < 6) return finish({ cancel: true })
        finish({ rect: r, vw: window.innerWidth, vh: window.innerHeight, dpr: window.devicePixelRatio })
      })
      window.addEventListener('keydown', onKey, true)
      document.documentElement.appendChild(host)
    })
  }

  let fp = null
  function fpStart() {
    const se = document.scrollingElement || document.documentElement
    fp = { startY: window.scrollY, startX: window.scrollX, hidden: [], behavior: se.style.scrollBehavior }
    se.style.scrollBehavior = 'auto'
    return {
      total: Math.max(se.scrollHeight, document.body ? document.body.scrollHeight : 0),
      vw: window.innerWidth,
      vh: window.innerHeight,
      dpr: window.devicePixelRatio,
      title: document.title
    }
  }
  function hideFixed() {
    for (const el of document.querySelectorAll('body *')) {
      const pos = getComputedStyle(el).position
      if ((pos === 'fixed' || pos === 'sticky') && el.style.visibility !== 'hidden') {
        fp.hidden.push([el, el.style.visibility])
        el.style.setProperty('visibility', 'hidden', 'important')
      }
    }
  }
  async function fpScroll(y, hide) {
    if (hide && fp && !fp.hidden.length) hideFixed()
    window.scrollTo(0, y)
    await frames(2)
    await sleep(120)
    return { y: window.scrollY }
  }
  function fpEnd() {
    if (!fp) return
    for (const [el, v] of fp.hidden) el.style.visibility = v
    const se = document.scrollingElement || document.documentElement
    se.style.scrollBehavior = fp.behavior
    window.scrollTo(fp.startX, fp.startY)
    fp = null
  }

  api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg) return
    if (msg.type === 'mask:clear') {
      // Re-read storage so "always mask" survives a recording stop hard-clear.
      api.storage.local
        .get(['lcMask', 'lcAlwaysMask'])
        .then((v) => {
          if (v.lcMask || v.lcAlwaysMask) setMask(true)
          else clearLiveMask()
        })
        .catch(() => clearLiveMask())
      sendResponse({ ok: true })
      return true
    }
    if (window.top !== window) return
    if (msg.type === 'viewport') {
      tag(document)
      sendResponse({
        screenX: window.screenX,
        screenY: window.screenY,
        outerWidth: window.outerWidth,
        outerHeight: window.outerHeight,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        secrets: collectSecrets()
      })
      return true
    }
    if (msg.type === 'sel:start') {
      selectArea(msg.label || 'Drag to select an area').then(sendResponse)
      return true
    }
    if (msg.type === 'fp:start') {
      sendResponse(fpStart())
      return true
    }
    if (msg.type === 'fp:scroll') {
      fpScroll(msg.y, msg.hideFixed).then(sendResponse)
      return true
    }
    if (msg.type === 'fp:end') {
      fpEnd()
      sendResponse({ ok: true })
      return true
    }
  })

  try {
    api.runtime.sendMessage({ type: 'app:status' }).catch(() => undefined)
  } catch (_) {
    /* extension context invalidated */
  }
})()
