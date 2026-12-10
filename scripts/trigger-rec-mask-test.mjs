/** Connect as a fake extension client and start/stop a short screen recording. */
import net from 'net'

const PIPE = process.env.REKOTO_PIPE || '\\\\.\\pipe\\Rekoto-bridge'
const action = process.argv[2] || 'start'

function send(socket, msg) {
  socket.write(JSON.stringify(msg) + '\n')
}

const socket = net.connect(PIPE, () => {
  send(socket, { type: 'hello', browser: 'chrome' })
  if (action === 'start') {
    setTimeout(() => {
      send(socket, {
        type: 'start',
        browser: 'chrome',
        title: 'Northline · Sign in',
        info: {
          screenX: 60,
          screenY: 40,
          outerWidth: 1000,
          outerHeight: 750,
          innerWidth: 980,
          innerHeight: 700,
          zoom: 1
        },
        opts: {
          mode: 'tab',
          camera: false,
          mic: false,
          systemAudio: false,
          controls: true,
          title: 'mask-test'
        }
      })
      console.log('sent start')
    }, 300)
  } else if (action === 'stop') {
    setTimeout(() => {
      send(socket, { type: 'stop' })
      console.log('sent stop')
      setTimeout(() => process.exit(0), 500)
    }, 200)
  }
})

socket.setEncoding('utf8')
let buf = ''
socket.on('data', (chunk) => {
  buf += chunk
  let i
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim()
    buf = buf.slice(i + 1)
    if (!line) continue
    try {
      const msg = JSON.parse(line)
      console.log('recv', msg.type, msg.recording != null ? `recording=${msg.recording} mask=${msg.mask}` : '')
      if (action === 'start' && msg.type === 'state' && msg.recording && msg.mask) {
        console.log('OK: app broadcast mask=true while recording')
      }
      if (action === 'start' && msg.type === 'state' && msg.recording && msg.mask === false) {
        console.log('WARN: recording but mask=false (check Settings → Mask sensitive fields)')
      }
    } catch {
      /* ignore */
    }
  }
})
socket.on('error', (e) => {
  console.error('pipe error', e.message)
  process.exit(1)
})

if (action === 'start') {
  setTimeout(() => {
    console.log('keeping pipe open 20s…')
  }, 1000)
  setTimeout(() => process.exit(0), 20000)
}
