import http from 'http'

const getJson = (url) =>
  new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let d = ''
        res.on('data', (c) => (d += c))
        res.on('end', () => resolve(JSON.parse(d)))
      })
      .on('error', reject)
  })

class Cdp {
  constructor(u) {
    this.u = u
    this.id = 0
    this.pending = new Map()
  }
  async connect() {
    this.ws = new WebSocket(this.u)
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res)
      this.ws.addEventListener('error', rej)
    })
    this.ws.addEventListener('message', (e) => {
      const msg = JSON.parse(e.data)
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)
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
          reject(new Error('timeout ' + method))
        }
      }, 10000)
    })
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
    return r.result?.value
  }
  close() {
    this.ws.close()
  }
}

const sample = `(() => {
  const el = document.getElementById('password');
  const cs = getComputedStyle(el);
  return {
    hasClass: document.documentElement.classList.contains('lc-mask'),
    styleEl: !!document.getElementById('lc-mask-style'),
    color: cs.color,
    fill: cs.webkitTextFillColor,
    security: cs.webkitTextSecurity || '',
    content: !!window.__RekotoContent,
    type: el.type
  };
})()`

const isMasked = (s) =>
  s?.hasClass &&
  s?.styleEl &&
  (s.security === 'disc' ||
    s.color === 'transparent' ||
    s.color === 'rgba(0, 0, 0, 0)' ||
    s.fill === 'transparent' ||
    s.fill === 'rgba(0, 0, 0, 0)')

const list = await getJson('http://127.0.0.1:9229/json/list')
console.log(
  'targets',
  list.map((t) => t.type + ':' + (t.title || t.url || '').slice(0, 70))
)
const pageT =
  list.find((t) => t.type === 'page' && /login-mask|Northline|Sign in|file:/i.test(t.title + ' ' + t.url)) ||
  list.find((t) => t.type === 'page')
const swT = list.find((t) => (t.type === 'service_worker' || t.type === 'background_page') && /chrome-extension:/.test(t.url || ''))
if (!pageT) throw new Error('no page')
if (!swT) throw new Error('no extension SW')

const page = new Cdp(pageT.webSocketDebuggerUrl)
await page.connect()
await page.send('Runtime.enable')
await page.eval(`(() => { const p = document.getElementById('password'); p.value = 'SecretPass123'; return true; })()`)

const before = await page.eval(sample)
console.log('BEFORE', before)
if (!before.content) throw new Error('content script missing')
if (isMasked(before)) throw new Error('already masked')

const sw = new Cdp(swT.webSocketDebuggerUrl)
await sw.connect()
await sw.send('Runtime.enable')
await sw.eval('chrome.storage.local.set({ lcMask: true })')

let during = null
for (let i = 0; i < 40; i++) {
  during = await page.eval(sample)
  if (isMasked(during)) break
  await new Promise((r) => setTimeout(r, 150))
}
console.log('DURING', during)
if (!isMasked(during)) throw new Error('not masked during recording')
console.log('PASS: masked while recording')

await sw.eval(`(async () => {
  await chrome.storage.local.set({ lcMask: false });
  const tabs = await chrome.tabs.query({});
  for (const t of tabs) {
    if (t.id == null) continue;
    try { await chrome.tabs.sendMessage(t.id, { type: 'mask:clear' }); } catch (_) {}
  }
  return true;
})()`)

let after = null
for (let i = 0; i < 40; i++) {
  after = await page.eval(sample)
  if (!after.hasClass && !after.styleEl) break
  await new Promise((r) => setTimeout(r, 150))
}
console.log('AFTER', after)
if (isMasked(after) || after.hasClass || after.styleEl) throw new Error('still masked after stop')
console.log('PASS: back to normal after stop')

const toggleOk = await page.eval(`(() => {
  const btn = document.getElementById('toggle-password');
  const p = document.getElementById('password');
  btn.click();
  const shown = p.type === 'text';
  btn.click();
  const hidden = p.type === 'password';
  return shown && hidden;
})()`)
console.log(toggleOk ? 'PASS: Show/Hide still works' : 'FAIL: toggle broken')
if (!toggleOk) process.exit(1)

page.close()
sw.close()
console.log('OK')
