import fs from 'fs'
import path from 'path'

const id = 'enopdbdfdabfjmnibejobebigmpkpglk'
const extPath = 'C:\\Work\\loom_clone\\extensions\\chrome'
const prefPath = path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'User Data', 'Default', 'Preferences')
const j = JSON.parse(fs.readFileSync(prefPath, 'utf8'))
if (!j.extensions) j.extensions = {}
if (!j.extensions.settings || Array.isArray(j.extensions.settings)) j.extensions.settings = {}
const manifest = JSON.parse(fs.readFileSync(path.join('C:\\Work\\loom_clone\\extensions\\chrome\\manifest.json'), 'utf8'))
j.extensions.settings[id] = {
  ...(j.extensions.settings[id] || {}),
  active_permissions: {
    api: ['alarms', 'clipboardWrite', 'downloads', 'nativeMessaging', 'storage', 'tabs'],
    explicit_host: ['<all_urls>'],
    scriptable_host: ['<all_urls>']
  },
  granted_permissions: {
    api: ['alarms', 'clipboardWrite', 'downloads', 'nativeMessaging', 'storage', 'tabs'],
    explicit_host: ['<all_urls>'],
    scriptable_host: ['<all_urls>']
  },
  commands: {},
  content_settings: [],
  creation_flags: 1,
  disable_reasons: [],
  from_bookmark: false,
  from_webstore: false,
  install_time: '13370000000000000',
  location: 4,
  manifest,
  path: extPath,
  state: 1,
  was_installed_by_default: false,
  was_installed_by_oem: false
}
fs.writeFileSync(prefPath, JSON.stringify(j))
console.log('updated', prefPath)
console.log('path', j.extensions.settings[id].path)
