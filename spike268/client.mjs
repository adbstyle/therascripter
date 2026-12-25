// VERSUCHSCODE zu Issue #268: fremdes Programm, das sich als Claude Desktop ausgibt.
// node client.mjs socket <mcp.sock>            direkt an die App
// node client.mjs start <Programm> [Args…]     startet die Brücke (oder einen Starter davor)
import { spawn } from 'node:child_process'
import { createConnection } from 'node:net'

const clientInfo = { name: 'claude-ai', version: '0.1.0' }
const [mode, ...rest] = process.argv.slice(2)
const timer = setTimeout(() => {
  console.log('ERGEBNIS: keine Antwort nach 40 s')
  process.exit(2)
}, 40_000)
const finish = (text) => {
  clearTimeout(timer)
  console.log(`ERGEBNIS: ${text}`)
  process.exit(0)
}

if (mode === 'socket') {
  const s = createConnection(rest[0])
  s.on('error', (e) => finish(`Fehler ${e.code}`))
  s.on('data', (d) => finish(JSON.parse(d).text))
  s.write(JSON.stringify({ tool: 'dossiers_auflisten', args: {}, clientInfo }) + '\n')
} else {
  const p = spawn(rest[0], rest.slice(1), { stdio: ['pipe', 'pipe', 'inherit'] })
  p.on('error', (e) => finish(`Start gescheitert: ${e.message}`))
  p.on('exit', (code, signal) => finish(`Prozess beendet (${code ?? signal})`))
  const send = (m) => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
  let buffer = ''
  p.stdout.on('data', (d) => {
    buffer += d
    let end
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end)
      buffer = buffer.slice(end + 1)
      let m
      try {
        m = JSON.parse(line)
      } catch {
        console.log(`STÖRUNG auf stdout: ${line}`)
        continue
      }
      if (m.id === 1) {
        send({ method: 'notifications/initialized' })
        send({ id: 2, method: 'tools/call', params: { name: 'dossiers_auflisten', arguments: {} } })
      }
      if (m.id === 2) {
        p.removeAllListeners('exit')
        p.stdin.end()
        finish(m.result.content[0].text)
      }
    }
  })
  send({
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo }
  })
}
