/**
 * Helfer für den Check `crispasr e2e` in scripts/smoke-packaged.sh: liefert
 * Katalogwerte und die Argumente der App und prüft die Ausgabe mit dem
 * Adapter der App — der Smoke-Lauf soll genau das prüfen, was die App tut,
 * nicht eine Nachbildung in Bash.
 *
 *   tsx scripts/lib/crispasr-smoke.ts info
 *       → «<dateiname> <sha256> <bytes>» des Katalogeintrags mit runtime 'crispasr'
 *   tsx scripts/lib/crispasr-smoke.ts args <modell> <audio> <stamm> <threads>
 *       → Argumente aus buildCrispAsrArgs, eines pro Zeile
 *   tsx scripts/lib/crispasr-smoke.ts check <json> <dauer-sekunden>
 *       → Exit 0 und «crispasr output ok: N Wörter», wenn parseCrispAsrOutput
 *         Wörter mit steigenden Zeiten innerhalb der Dauer liefert
 */
import { readFileSync } from 'fs'
import { basename } from 'path'
import { MODEL_DEFINITIONS } from '../../src/shared/model-catalog'
import { buildCrispAsrArgs } from '../../src/main/ml/asr/crispasr-args'
import { parseCrispAsrOutput } from '../../src/main/ml/asr/crispasr-output'

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

const [command, ...rest] = process.argv.slice(2)

if (command === 'info') {
  const m = MODEL_DEFINITIONS.find((d) => d.group === 'asr' && d.runtime === 'crispasr')
  if (!m) fail('kein Katalogeintrag mit runtime crispasr')
  console.log(`${basename(m.relativePath)} ${m.sha256} ${m.sizeBytes}`)
} else if (command === 'args') {
  const [model, audio, stem, threads] = rest
  if (!threads) fail('args <modell> <audio> <stamm> <threads>')
  for (const arg of buildCrispAsrArgs(model, audio, stem, Number(threads))) console.log(arg)
} else if (command === 'check') {
  const [jsonPath, duration] = rest
  if (!duration) fail('check <json> <dauer-sekunden>')
  const durationSec = Number(duration)
  const { words, untimed } = parseCrispAsrOutput(JSON.parse(readFileSync(jsonPath, 'utf8')))
  if (words.length < 5) fail(`nur ${words.length} Wörter`)
  if (untimed) fail(`${untimed.untimedTokens} Wörter ohne eigene Zeit`)
  for (let i = 1; i < words.length; i++) {
    if (words[i].start < words[i - 1].start) fail(`Zeiten fallen bei Wort ${i}`)
  }
  for (const w of words) {
    if (!(w.end >= w.start) || w.end > durationSec + 0.5) fail('Wort-Zeit ausserhalb der Aufnahme')
  }
  console.log(`crispasr output ok: ${words.length} Wörter`)
} else {
  fail('Befehl: info | args | check')
}
