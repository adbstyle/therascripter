import { useCallback, useEffect, useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import type { BlocklistEntry, PlaceholderType } from '../../../shared/types'
import { ConfirmDialog } from './ConfirmDialog'
import { BlocklistDialog } from './BlocklistDialog'
import { SectionTitle } from './settings/SettingsUi'
import { settingsButtonPrimary, settingsIconButton } from './settings/settingsStyles'
import { tooltip } from './tooltip/tooltip'

const PLACEHOLDER_TYPE_LABELS: Record<PlaceholderType, string> = {
  PERSON: 'Person',
  ORT: 'Ort',
  DATUM: 'Datum',
  KONTAKT: 'Kontakt',
  ORGANISATION: 'Organisation',
  MEDIZINISCH: 'Medizinisch',
  SONSTIGES: 'Sonstiges'
}

function formatDate(isoString: string): string {
  return new Date(isoString).toLocaleDateString('de-CH', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  })
}

type DialogMode = null | { type: 'add' } | { type: 'edit'; entry: BlocklistEntry }

export default function BlocklistManager(): React.JSX.Element {
  const [entries, setEntries] = useState<BlocklistEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [dialogMode, setDialogMode] = useState<DialogMode>(null)
  const [deleteTarget, setDeleteTarget] = useState<BlocklistEntry | null>(null)

  const refresh = useCallback(async () => {
    try {
      setError(null)
      const result = await window.api.blocklist.list()
      setEntries(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sperrliste konnte nicht geladen werden')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  const handleAdd = useCallback(async (term: string, placeholderType: PlaceholderType) => {
    try {
      const newEntry = await window.api.blocklist.add(term, placeholderType)
      setEntries((prev) => [...prev, newEntry])
      setDialogMode(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Begriff konnte nicht hinzugefügt werden')
    }
  }, [])

  const handleEdit = useCallback(
    async (term: string, placeholderType: PlaceholderType) => {
      if (!dialogMode || dialogMode.type !== 'edit') return
      try {
        const updated = await window.api.blocklist.update(
          dialogMode.entry.id,
          term,
          placeholderType
        )
        if (updated) {
          setEntries((prev) => prev.map((e) => (e.id === updated.id ? updated : e)))
        }
        setDialogMode(null)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Begriff konnte nicht aktualisiert werden')
      }
    },
    [dialogMode]
  )

  const handleDelete = useCallback(async () => {
    if (!deleteTarget) return
    try {
      const success = await window.api.blocklist.delete(deleteTarget.id)
      if (success) {
        setEntries((prev) => prev.filter((e) => e.id !== deleteTarget.id))
      }
      setDeleteTarget(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Begriff konnte nicht gelöscht werden')
    }
  }, [deleteTarget])

  const ready = !loading && !error

  return (
    <>
      <div className="flex items-center gap-4">
        <div className="flex min-w-0 flex-1 items-baseline gap-2.5">
          <SectionTitle>Sperrliste</SectionTitle>
          {ready && (
            <span className="text-sm text-text-secondary">
              {entries.length === 1 ? '1 Begriff' : `${entries.length} Begriffe`}
            </span>
          )}
        </div>
        {ready && (
          <button
            type="button"
            className={settingsButtonPrimary}
            onClick={() => setDialogMode({ type: 'add' })}
          >
            <Plus className="h-[15px] w-[15px]" strokeWidth={2.25} aria-hidden />
            Begriff hinzufügen
          </button>
        )}
      </div>
      <p className="mb-3.5 mt-2 text-sm text-text-secondary">
        Diese Begriffe werden beim Pseudonymisieren immer durch Platzhalter ersetzt. Bereits
        verarbeitete Einträge ändern sich nicht. Dort markieren Sie das Wort und wählen «Auf
        Sperrliste setzen».
      </p>

      {loading ? (
        <div className="flex flex-1 items-center justify-center">
          <p className="text-sm text-text-secondary">Laden...</p>
        </div>
      ) : error ? (
        <div className="flex flex-1 items-center justify-center">
          <p className="text-sm text-error-text">{error}</p>
        </div>
      ) : entries.length === 0 ? (
        <p className="border-t border-border py-8 text-center text-sm text-text-secondary">
          Noch keine Begriffe vorhanden.
        </p>
      ) : (
        <table className="w-full table-fixed">
          <thead>
            <tr className="border-b border-border text-left text-xs text-text-secondary">
              <th className="pb-1.5 pr-3 font-semibold">Begriff</th>
              <th className="w-[124px] pb-1.5 pr-3 font-semibold">Typ</th>
              <th className="w-[92px] pb-1.5 pr-3 font-semibold">Erstellt</th>
              <th className="w-16 pb-1.5 font-semibold">
                <span className="sr-only">Aktionen</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.id} className="h-10 border-b border-border text-sm">
                <td className="truncate pr-3 text-text-primary" title={entry.term}>
                  {entry.term}
                </td>
                <td className="pr-3 text-text-secondary">
                  {PLACEHOLDER_TYPE_LABELS[entry.placeholderType]}
                </td>
                <td className="whitespace-nowrap pr-3 text-text-secondary">
                  {formatDate(entry.createdAt)}
                </td>
                <td>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      className={settingsIconButton}
                      onClick={() => setDialogMode({ type: 'edit', entry })}
                      aria-label={`${entry.term} bearbeiten`}
                      {...tooltip('Bearbeiten')}
                    >
                      <Pencil className="h-[15px] w-[15px]" strokeWidth={1.75} aria-hidden />
                    </button>
                    <button
                      type="button"
                      className={settingsIconButton}
                      onClick={() => setDeleteTarget(entry)}
                      aria-label={`${entry.term} löschen`}
                      {...tooltip('Löschen')}
                    >
                      <Trash2 className="h-[15px] w-[15px]" strokeWidth={1.75} aria-hidden />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {dialogMode && (
        <BlocklistDialog
          mode={dialogMode.type}
          initialTerm={dialogMode.type === 'edit' ? dialogMode.entry.term : undefined}
          initialType={dialogMode.type === 'edit' ? dialogMode.entry.placeholderType : undefined}
          onConfirm={dialogMode.type === 'add' ? handleAdd : handleEdit}
          onCancel={() => setDialogMode(null)}
        />
      )}

      {deleteTarget && (
        <ConfirmDialog
          title="Begriff löschen"
          message={`«${deleteTarget.term}» aus der Sperrliste entfernen?`}
          confirmLabel="Löschen"
          destructive
          onConfirm={handleDelete}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </>
  )
}
