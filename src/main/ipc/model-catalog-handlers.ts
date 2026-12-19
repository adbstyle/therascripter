import { ipcMain } from 'electron'
import { validateIpc } from '../utils/ipc-helpers'
import { getAppUpdateService } from '../services/app-update-deps'
import {
  abortModelDownload,
  clearActiveModel,
  deleteModel,
  downloadSingleModel,
  getActiveModelIdBelief,
  getModelById,
  getModelsByGroup,
  isModelInstalled,
  isModelVerified,
  setActiveModel
} from '../services/ModelDownloadService'
import { getBackgroundModelState } from '../services/model-provisioners'
import {
  ClearActiveModelPayloadSchema,
  ListModelsPayloadSchema,
  ModelIdPayloadSchema,
  SetActiveModelPayloadSchema,
  isSlotModelGroup,
  type ModelCatalogEntry,
  type ModelGroup,
  type SlotModelGroup
} from '../../shared/validation/model-catalog-schemas'

/**
 * Gruppe, deren Liste nach einer Aktion zurückgeht. Das Suchmodell hat keine
 * Liste (Statuskarte statt Katalog) — Aktionen darauf scheitern ohnehin
 * vorher (Pflichtmodell, nicht löschbar).
 */
function listGroupOf(group: ModelGroup | undefined): SlotModelGroup {
  return group && isSlotModelGroup(group) ? group : 'asr'
}

function buildCatalogEntries(group: SlotModelGroup): ModelCatalogEntry[] {
  // Issue #84 Story E follow-up — read the raw settings belief, not the
  // disk-filtered active id. The two flags must be reported independently
  // so the renderer's <ModelStatusBadge> can surface the `inconsistent`
  // state (active=true ∧ installed=false) when settings drift from disk.
  // Executors keep using `getActiveModelId` (the filtered variant).
  const activeBeliefId = getActiveModelIdBelief(group)
  return getModelsByGroup(group).map((def) => ({
    id: def.id,
    label: def.label,
    description: def.description,
    sizeBytes: def.sizeBytes,
    group,
    isRequired: def.isRequired === true,
    languages: def.languages,
    accuracyScore: def.accuracyScore,
    speedScore: def.speedScore,
    hfRepo: def.hfRepo,
    // Nachgeladene flache Dateien erst mit Versions-Eintrag (Prüfsumme) als
    // installiert — der Download benennt `.partial` vor der Prüfung um
    isInstalled: def.backgroundDownload === true ? isModelVerified(def) : isModelInstalled(def.id),
    isActive: def.id === activeBeliefId,
    ...(def.backgroundDownload === true
      ? {
          backgroundDownload: true,
          backgroundState: getBackgroundModelState(def.id) ?? undefined
        }
      : {})
  }))
}

export function registerModelCatalogHandlers(): void {
  ipcMain.handle('modelCatalog:list', (_event, payload: unknown) => {
    const { group } = validateIpc(ListModelsPayloadSchema, payload, 'modelCatalog:list')
    return buildCatalogEntries(group)
  })

  // Backward-compat — kann nach UI-Migration entfernt werden
  ipcMain.handle('modelCatalog:listAsr', () => buildCatalogEntries('asr'))

  ipcMain.handle('modelCatalog:download', async (_event, payload: unknown) => {
    const { id } = validateIpc(ModelIdPayloadSchema, payload, 'modelCatalog:download')
    // Ein Update-Download pausiert so lange (ein Download nach dem anderen);
    // danach berechnet es sich neu — ein frisch geladenes Modell braucht kein Update (#167)
    const updates = getAppUpdateService()
    if (updates) await updates.withStagingPaused(() => downloadSingleModel(id))
    else await downloadSingleModel(id)
    return buildCatalogEntries(listGroupOf(getModelById(id)?.group))
  })

  ipcMain.handle('modelCatalog:delete', async (_event, payload: unknown) => {
    const { id } = validateIpc(ModelIdPayloadSchema, payload, 'modelCatalog:delete')
    const groupBefore = listGroupOf(getModelById(id)?.group)
    try {
      await deleteModel(id)
    } finally {
      // Kein Update für ein gelöschtes Modell (#144, #167)
      getAppUpdateService()?.handleModelsChanged()
    }
    return buildCatalogEntries(groupBefore)
  })

  ipcMain.handle('modelCatalog:setActive', (_event, payload: unknown) => {
    const { group, id } = validateIpc(
      SetActiveModelPayloadSchema,
      payload,
      'modelCatalog:setActive'
    )
    setActiveModel(group, id)
    return buildCatalogEntries(group)
  })

  ipcMain.handle('modelCatalog:clearActive', (_event, payload: unknown) => {
    const { group } = validateIpc(
      ClearActiveModelPayloadSchema,
      payload,
      'modelCatalog:clearActive'
    )
    clearActiveModel(group)
    return buildCatalogEntries(group)
  })

  // Cancel läuft gegen dasselbe abortSignal-Singleton, das auch downloadSingleModel nutzt —
  // funktioniert für laufende Downloads, egal ob via First-Launch oder Catalog-API gestartet.
  ipcMain.handle('modelCatalog:cancelDownload', () => {
    abortModelDownload()
  })
}
