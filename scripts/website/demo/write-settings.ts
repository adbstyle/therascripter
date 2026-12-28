/**
 * Startzustand der Demo-Instanz (Epic #172): schreibt settings.json so, wie es
 * eine eingerichtete Installation der aktuellen Version hat. Modell-IDs, Hashes
 * und Version kommen aus dem Quellcode, damit die Instanz nichts nachlädt,
 * nichts umstellt und keine Neuerungen zeigt.
 *
 * Usage: tsx scripts/website/demo/write-settings.ts <settings.json> <models-dir>
 */
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { MODEL_DEFINITIONS, isPublished } from '../../../src/shared/model-catalog'
import {
  ASR_DEFAULT_GENERATION,
  ASR_DEFAULT_SWITCH
} from '../../../src/shared/constants/asr-default'
import {
  DEFAULT_DIARIZATION_PIPELINE,
  DIARIZATION_DEFAULT_GENERATION
} from '../../../src/shared/validation/model-catalog-schemas'

const [file, modelsDir] = process.argv.slice(2)
if (!file || !modelsDir) throw new Error('Usage: write-settings.ts <settings.json> <models-dir>')
const { version } = JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf8'))

const present = MODEL_DEFINITIONS.filter(
  (m) => isPublished(m) && existsSync(join(modelsDir, m.checkPath))
)
for (const m of MODEL_DEFINITIONS.filter((m) => m.isRequired && isPublished(m))) {
  if (!present.includes(m)) console.warn(`Achtung: Modell «${m.label}» fehlt in ${modelsDir}`)
}

const installedAt = new Date().toISOString()
writeFileSync(
  file,
  JSON.stringify(
    {
      activeModels: {
        transcription: ASR_DEFAULT_SWITCH.to,
        diarization: 'pyannote-suite',
        diarizationPipeline: DEFAULT_DIARIZATION_PIPELINE,
        ner: 'flair-ner-german-large',
        ocr: 'apple-vision',
        summarization: present.find((m) => m.group === 'summarization')?.id ?? null
      },
      asrDefaultGeneration: ASR_DEFAULT_GENERATION,
      diarizationDefaultGeneration: DIARIZATION_DEFAULT_GENERATION,
      installedModelVersions: Object.fromEntries(
        present.map((m) => [`prod:${m.id}`, { version, sha256: m.sha256, installedAt }])
      ),
      autoUpdate: false,
      whatsNew: { lastRunVersion: version, dismissed: true },
      firstLaunchDone: true,
      modelsDownloaded: true,
      microphoneWasGranted: false,
      consentReminderShown: false,
      backgroundReminderShown: true,
      theme: 'light',
      viewMode: 'pseudonymized',
      sidebarOpen: true,
      sidePanelOpen: true
    },
    null,
    2
  )
)
