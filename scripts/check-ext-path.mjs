import fs from 'fs'
import path from 'path'
import net from 'net'
import { spawnSync } from 'child_process'

const pipe = net.connect('\\\\.\\pipe\\Rekoto-bridge', () => {
  pipe.write(JSON.stringify({ type: 'hello', browser: 'chrome' }) + '\n')
})
pipe.setEncoding('utf8')
pipe.on('data', (d) => {
  for (const line of d.split('\n')) {
    if (!line.trim()) continue
    try {
      const m = JSON.parse(line)
      if (m.type === 'state') {
        console.log('STATE', JSON.stringify(m))
        pipe.end()
      }
    } catch {
      /* ignore */
    }
  }
})
setTimeout(() => {}, 1500)

const root = path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'User Data')
for (const prof of fs.readdirSync(root)) {
  const pref = path.join(root, prof, 'Preferences')
  if (!fs.existsSync(pref)) continue
  const c = fs.readFileSync(pref, 'utf8')
  if (!c.includes('enopdbdfdabfjmnibejobebigmpkpglk')) continue
  const m = c.match(/enopdbdfdabfjmnibejobebigmpkpglk[\s\S]{0,1200}?"path"\s*:\s*"([^"]+)"/)
  console.log('profile', prof, 'path', m?.[1] || '(no path field near id)')
}

// Search Preferences JSON properly
for (const prof of ['Default', ...fs.readdirSync(root).filter((n) => n.startsWith('Profile'))]) {
  const pref = path.join(root, prof, 'Preferences')
  if (!fs.existsSync(pref)) continue
  try {
    const j = JSON.parse(fs.readFileSync(pref, 'utf8'))
    const s = j.extensions?.settings?.enopdbdfdabfjmnibejobebigmpkpglk
    if (s) console.log('settings entry', prof, s.path, 'state', s.state)
  } catch {
    /* ignore */
  }
}

const candidates = [
  'c:\\Work\\loom_clone\\extensions\\chrome\\content.js',
  'c:\\Work\\loom_clone\\extensions\\shared\\content.js'
]
for (const f of candidates) {
  const t = fs.readFileSync(f, 'utf8')
  console.log(f, 'has setMask', t.includes('function setMask'), 'has remove lcMask only', /storage\.local\.remove\(\['lcMask'\]\)/.test(t) && !t.includes('function setMask'))
}

// Find unpacked path via Windows shortcut search in Local Extension Settings metadata - skip
const r = spawnSync(
  'powershell.exe',
  [
    '-NoProfile',
    '-Command',
    `Get-ChildItem -Path \"$env:LOCALAPPDATA\\Google\\Chrome\\User Data\" -Recurse -Filter content.js -ErrorAction SilentlyContinue | Where-Object { Select-String -Path $_.FullName -Pattern '__RekotoContent|lc-mask' -Quiet } | Select-Object -First 15 FullName, LastWriteTime | Format-Table -AutoSize | Out-String -Width 200`
  ],
  { encoding: 'utf8' }
)
console.log(r.stdout || r.stderr)
