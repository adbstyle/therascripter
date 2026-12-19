import { DEFAULT_ASR_RUNTIME } from '../../../shared/model-catalog'
import type { AsrRuntime, ModelDefinition } from '../../../shared/model-catalog'
import type { AsrEngine } from './AsrEngine'
import { WhisperCppEngine } from './WhisperCppEngine'
import { CrispAsrEngine } from './CrispAsrEngine'

// Eine Laufzeit ohne Eintrag hier ist ein Programmierfehler (Katalog nennt
// ein Programm, das die App nicht bündelt) — lieber laut scheitern, als das
// Modell dem falschen Programm zu geben.
const ENGINE_FACTORIES: Partial<Record<AsrRuntime, () => AsrEngine>> = {
  'whisper-cpp': () => new WhisperCppEngine(),
  crispasr: () => new CrispAsrEngine()
}

export function resolveAsrEngine(model: Pick<ModelDefinition, 'id' | 'runtime'> | null): AsrEngine {
  const runtime = model?.runtime ?? DEFAULT_ASR_RUNTIME
  const factory = ENGINE_FACTORIES[runtime]
  if (!factory) {
    throw new Error(
      `Transkriptions-Modell «${model?.id ?? 'unbekannt'}» braucht die Laufzeit «${runtime}», die diese App-Version nicht enthält.`
    )
  }
  return factory()
}
