import { useEffect, useState } from 'react'
import type {
  DiarizationPipeline,
  ModelCatalogEntry
} from '../../../../shared/validation/model-catalog-schemas'
import { useToast } from '../../hooks/useToast'
import ModelRow from './ModelRow'

interface PipelineInfo {
  id: DiarizationPipeline
  label: string
  description: string
}

const PIPELINE_INFOS: PipelineInfo[] = [
  {
    id: 'pyannote/speaker-diarization-community-1',
    label: 'Diarization Community 1',
    description:
      'Standard-Pipeline. Bessere Sprechertrennung auf Deutsch (DER ca. 8.3 % laut HF). VBx Clustering.'
  },
  {
    id: 'pyannote/speaker-diarization-3.1',
    label: 'Diarization 3.1',
    description: 'Frühere Standard-Pipeline. Agglomerative Clustering.'
  }
]

/**
 * Build a pseudo-ModelCatalogEntry so the pipeline choices render as
 * ModelRows. Both pipelines piggyback on the installed pyannote-suite —
 * this section is only mounted when the suite is on disk (gated by
 * ModelsSettings, Story E), so `isInstalled: true` is accurate here.
 */
function toCatalogEntry(info: PipelineInfo, isActive: boolean): ModelCatalogEntry {
  return {
    id: info.id,
    label: info.label,
    description: info.description,
    sizeBytes: 0,
    group: 'diarization',
    isRequired: true,
    hfRepo: info.id,
    isInstalled: true,
    isActive
  }
}

/** Zeilen der beiden Pipelines des installierten pyannote-Pakets. */
export default function DiarizationPipelineSection({
  busy = false
}: {
  busy?: boolean
}): React.JSX.Element {
  const toast = useToast()
  const [active, setActive] = useState<DiarizationPipeline | null>(null)

  useEffect(() => {
    window.api.pipeline.getDiarization().then(setActive)
  }, [])

  const handleActivate = async (pipeline: DiarizationPipeline): Promise<void> => {
    if (pipeline === active) return
    try {
      await window.api.pipeline.setDiarization(pipeline)
      setActive(pipeline)
      toast.success(
        'Pipeline aktiviert. Neue Aufnahmen verwenden ab jetzt diese Pipeline — bereits verarbeitete Aufnahmen bleiben unverändert.'
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <>
      {PIPELINE_INFOS.map((info) => (
        <ModelRow
          key={info.id}
          model={toCatalogEntry(info, active === info.id)}
          busy={busy}
          deletable={false}
          onActivate={() => handleActivate(info.id)}
        />
      ))}
    </>
  )
}
