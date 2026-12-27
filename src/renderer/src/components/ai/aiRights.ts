import type { AiDossierRight, AiRight } from '../../../../shared/types/AiConnection'

/** Rechte nach Dossier; kein Eintrag = kein Recht. */
export type AiRightsMap = ReadonlyMap<string, AiRight>

export function toRightsMap(rights: readonly AiDossierRight[]): AiRightsMap {
  return new Map(rights.map((r) => [r.dossierId, r.right]))
}

export function toRightsList(rights: AiRightsMap): AiDossierRight[] {
  return [...rights].map(([dossierId, right]) => ({ dossierId, right }))
}

/** Lesen abwählen entzieht auch das Schreiben; Lesen ankreuzen lässt ein Schreibrecht stehen. */
export function setRead(rights: AiRightsMap, ids: readonly string[], on: boolean): AiRightsMap {
  const next = new Map(rights)
  for (const id of ids) {
    if (!on) next.delete(id)
    else if (!next.has(id)) next.set(id, 'read')
  }
  return next
}

/** Schreiben schliesst Lesen ein; Schreiben abwählen lässt das Lesen stehen. */
export function setWrite(rights: AiRightsMap, ids: readonly string[], on: boolean): AiRightsMap {
  const next = new Map(rights)
  for (const id of ids) {
    if (on) next.set(id, 'write')
    else if (next.get(id) === 'write') next.set(id, 'read')
  }
  return next
}
