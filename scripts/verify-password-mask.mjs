/**
 * E2E: load unpacked Rekoto extension + Northline fixture, toggle lcMask
 * the same way background.js does when recording starts/stops, and assert
 * the password field is masked then restored.
 */
import { spawn } from 'child_process'
import fs from 'fs'
import http from 'http'
import path from 'path'
import { fileURLToPath } from 'url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const fixture = path.join(root, 'fixtures', 'login-mask-test.html')
const ext = path.join(root, 'extensions', 'chrome')
const profile = path.join(root, 'fixtures', 'mask-verify-profile')
const port = 9229

const chromePath = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe')
]
  .filter(Boolean)
  .find((p) => fs.existsSync(p))

if (!chromePath) {
  console.error('FAIL: Chrome not found')
  process.exit(1)
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let data = ''
        res.on('data', (c) => (data += c))
        res.on('end', () => {
          try {
            resolve(JSON.parse(data))
          } catch (e) {
            reject(e)
          }
        })
      })
      .on('error', reject)
  })
}

async function waitFor(fn, label, tries = 60) {
  let last
  for (let i = 0; i < tries; i++) {
    try {
      const v = await fn()
      if (v) return v
    } catch (e) {
      last = e
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`${label}: ${last?.message || 'timed out'}`)
}

class Cdp {
  constructor(wsUrl) {
    this.wsUrl = wsUrl
    this.id = 0
    this.pending = new Map()
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl)
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve)
      this.ws.addEventListener('error', reject)
    })
    this.ws.addEventListener('message', (e) => {
      const msg = JSON.parse(typeof e.data === 'string' ? e.data : e.data.toString())
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)))
        else resolve(msg.result)
      }
    })
  }
  send(method, params = {}) {
    const id = ++this.id
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id)
          reject(new Error(`CDP timeout: ${method}`))
        }
      }, 12000)
    })
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'eval failed')
    return r.result?.value
  }
  close() {
    try {
      this.ws.close()
    } catch {
      /* ignore */
    }
  }
}

const sampleStyles = `(() => {
  const el = document.getElementById('password');
  if (!el) return null;
  const cs = getComputedStyle(el);
  return {
    hasClass: document.documentElement.classList.contains('lc-mask'),
    styleEl: !!document.getElementById('lc-mask-style'),
    color: cs.color,
    fill: cs.webkitTextFillColor,
    security: cs.webkitTextSecurity || '',
    caret: cs.caretColor,
    bg: cs.backgroundColor,
    value: el.value,
    type: el.type
  };
})()`

function killVerifyChrome() {
  try {
    spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `Get-CimInstance Win32_Process -Filter "name='chrome.exe'" | Where-Object { $_.CommandLine -like '*mask-verify-profile*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`
      ],
      { stdio: 'ignore' }
    )
  } catch {
    /* ignore */
  }
}

function isMasked(s) {
  if (!s?.hasClass || !s?.styleEl) return false
  const transparent = (c) => c === 'transparent' || c === 'rgba(0, 0, 0, 0)' || c === 'rgba(0,0,0,0)'
  return s.security === 'disc' || transparent(s.color) || transparent(s.fill)
}

async function main() {
  killVerifyChrome()
  await new Promise((r) => setTimeout(r, 800))
  fs.mkdirSync(profile, { recursive: true })

  const chrome = spawn(
    chromePath,
    [
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      `--disable-extensions-except=${ext}`,
      `--load-extension=${ext}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-popup-blocking',
      `file:///${fixture.replace(/\\/g, '/')}`
    ],
    { stdio: 'ignore', detached: true }
  )
  chrome.unref()

  const pageTarget = await waitFor(async () => {
    const list = await getJson(`http://127.0.0.1:${port}/json/list`)
    return (
      list.find((t) => t.type === 'page' && /login-mask-test|Northline|Sign in|file:/i.test(`${t.title} ${t.url}`)) ||
      list.find((t) => t.type === 'page')
    )
  }, 'fixture page')

  const page = new Cdp(pageTarget.webSocketDebuggerUrl)
  await page.connect()
  await page.send('Runtime.enable')
  await page.eval(`(() => { const p = document.getElementById('password'); p.focus(); p.value = 'SecretPass123'; return true; })()`)

  const hasContent = await waitFor(() => page.eval('!!window.__RekotoContent'), 'content script')
  console.log('content script:', hasContent)

  const before = await page.eval(sampleStyles)
  console.log('BEFORE:', before)
  if (before.hasClass || before.styleEl || isMasked(before)) {
    console.error('FAIL: already masked before recording')
    process.exitCode = 1
  }

  // Find extension service worker and set lcMask like background applyState does.
  const swTarget = await waitFor(async () => {
    const list = await getJson(`http://127.0.0.1:${port}/json/list`)
    return list.find((t) => (t.type === 'service_worker' || t.type === 'background_page') && /chrome-extension:\/\//.test(t.url || ''))
  }, 'extension service worker')

  const sw = new Cdp(swTarget.webSocketDebuggerUrl)
  await sw.connect()
  await sw.send('Runtime.enable')

  console.log('Recording ON → storage.lcMask = true')
  await sw.eval(`chrome.storage.local.set({ lcMask: true })`)

  const during = await waitFor(async () => {
    const s = await page.eval(sampleStyles)
    return isMasked(s) ? s : null
  }, 'masked styles while recording')
  console.log('DURING:', during)
  console.log('PASS: password field masked while recording')

  console.log('Recording OFF → storage.lcMask = false + mask:clear')
  await sw.eval(`(async () => {
    await chrome.storage.local.set({ lcMask: false });
    const tabs = await chrome.tabs.query({});
    for (const t of tabs) {
      if (t.id == null) continue;
      try { await chrome.tabs.sendMessage(t.id, { type: 'mask:clear' }); } catch (_) {}
    }
    return true;
  })()`)

  const after = await waitFor(async () => {
    const s = await page.eval(sampleStyles)
    return !s.hasClass && !s.styleEl ? s : null
  }, 'cleared styles after stop')
  console.log('AFTER:', after)

  if (isMasked(after)) {
    console.error('FAIL: still masked after stop')
    process.exitCode = 1
  } else {
    console.log('PASS: password field back to normal after stop')
  }

  // Show/Hide toggle still works after clear
  const toggleOk = await page.eval(`(() => {
    const btn = document.getElementById('toggle-password');
    const p = document.getElementById('password');
    btn.click();
    const shown = p.type === 'text' && btn.getAttribute('aria-pressed') === 'true';
    btn.click();
    const hidden = p.type === 'password' && btn.getAttribute('aria-pressed') === 'false';
    return shown && hidden;
  })()`)
  console.log('Show/Hide toggle after stop:', toggleOk ? 'PASS' : 'FAIL')
  if (!toggleOk) process.exitCode = 1

  page.close()
  sw.close()
  killVerifyChrome()

  if (process.exitCode) process.exit(process.exitCode)
  console.log('OK: hides during recording, normal after finish')
}

main().catch((e) => {
  console.error('FAIL:', e.stack || e.message)
  killVerifyChrome()
  process.exit(1)
})
