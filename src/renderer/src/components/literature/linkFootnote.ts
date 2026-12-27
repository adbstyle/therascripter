import { useAiOverview } from '../../hooks/useAiOverview'

/** Verknüpfen weitet aus, was eine verbundene KI-Anwendung liest (#279, #284). */
export const AI_LINK_FOOTNOTE =
  'Eine KI-Anwendung, die ein verknüpftes Patientendossier lesen darf, erhält auch das Werk im Originalwortlaut.'

/** Der Hinweis, nur solange eine KI-Anwendung verbunden ist. */
export function useLinkFootnote(): string | undefined {
  const overview = useAiOverview()
  return overview.data && overview.data.connections.length > 0 ? AI_LINK_FOOTNOTE : undefined
}
