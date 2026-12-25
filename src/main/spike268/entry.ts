// VERSUCHSCODE zu Issue #268. Ersetzt im Versuchs-Build src/main/index.ts als Einstieg.
import { app } from 'electron'
import { mkdirSync } from 'fs'
import { join } from 'path'
import { BRIDGE_FLAG, ROOT } from './common'
import { startBridge } from './bridge'
import { startHost } from './host'

const isBridge = process.argv.includes(BRIDGE_FLAG)

// Vor jedem anderen Zugriff umlenken: Datenbank, Einstellungen, Protokolle.
// getDataDir() nutzt app.getPath('home') und landet damit in ROOT/home/.therascript.
const home = join(ROOT, 'home')
const userData = join(ROOT, isBridge ? 'userdata-bruecke' : 'userdata')
for (const dir of [home, userData, join(userData, 'logs')]) mkdirSync(dir, { recursive: true })
app.setPath('home', home)
app.setPath('userData', userData)
app.setPath('sessionData', userData)
app.setPath('crashDumps', join(userData, 'crash'))
app.setAppLogsPath(join(userData, 'logs'))

if (isBridge) {
  startBridge()
} else {
  void startHost().then((isFirst) => {
    if (isFirst) return import('../index')
    app.exit(0)
    return undefined
  })
}
