import { isAbsolute } from 'path'

/**
 * Argumente für `crispasr` (CrispASR v0.8.60, Backend cohere_v2).
 *
 * Das Programm enthält Download-Code (curl/wget über `sh`, Hunderte
 * Hugging-Face-Adressen): `-m auto` lädt ohne Rückfrage ein Modell herunter,
 * ebenso `--hf-repo` und mehrere `… auto`-Optionen. Die App übergibt deshalb
 * IMMER einen absoluten Pfad zu einer Modelldatei und nie eine dieser
 * Optionen. Mit ausdrücklichem Modellpfad gab es in Phase 0 keinen einzigen
 * Netzzugriff (Sandbox, die bei jedem Netzzugriff beendet).
 *
 * - `--backend cohere_v2`: kein Raten anhand der Datei; eine falsche oder
 *   abgeschnittene Datei endet mit Exit 13 statt in einem anderen Backend.
 * - `-ojf -of <stamm>`: JSON nach `<stamm>.json` (die Endung hängt das
 *   Programm immer an). stdout trägt zusätzlich das ganze Transkript und wird
 *   vom Aufrufer verworfen.
 * - `--require-word-timestamps`: Fehler, wenn einem Abschnitt Wort-Zeiten
 *   fehlen (griff in Phase 0 nie; der Adapter prüft selbst).
 * - `--transcript-mode verbatim`: Füllwörter bleiben, `removeFillerWords`
 *   entfernt sie wie bei whisper-cli. Alle Messwerte sind verbatim.
 * - `-np`: weniger stderr. Lebenszeichen (BENCH-Zeilen), Fehler und das
 *   Metal-Log bleiben.
 */
export function buildCrispAsrArgs(
  modelPath: string,
  audioPath: string,
  outputStem: string,
  threadCount: number
): string[] {
  for (const [name, path] of [
    ['Modell', modelPath],
    ['Audio', audioPath],
    ['Ausgabe', outputStem]
  ] as const) {
    if (!isAbsolute(path)) {
      throw new Error(`crispasr: ${name}-Pfad muss absolut sein`)
    }
  }
  return [
    '-m',
    modelPath,
    '--backend',
    'cohere_v2',
    '-f',
    audioPath,
    '-l',
    'de',
    '--transcript-mode',
    'verbatim',
    '--require-word-timestamps',
    '-ojf',
    '-of',
    outputStem,
    '-t',
    String(threadCount),
    '-np'
  ]
}
