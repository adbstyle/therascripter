import { useCallback, useEffect, useState } from 'react'
import type { AboutInfo } from '../../../shared/types'
import { ConfirmDialog } from './ConfirmDialog'
import { formatBytes } from '../utils/formatBytes'
import AppLogo from './AppLogo'
import { AiDisclosure } from './ai/AiDisclosure'
import { AI_DISCLOSURE_HEADING } from '../../../shared/ai/disclosure'
import {
  DISTRIBUTED_MODEL_ACKNOWLEDGMENTS,
  SOFTWARE_ACKNOWLEDGMENTS,
  type Acknowledgment
} from '../constants/acknowledgments'

export default function AboutPage(): React.JSX.Element {
  const [info, setInfo] = useState<AboutInfo | null>(null)
  const [showUninstall, setShowUninstall] = useState(false)

  useEffect(() => {
    window.api.system.aboutInfo().then(setInfo)
  }, [])

  const handleUninstall = useCallback(async () => {
    setShowUninstall(false)
    await window.api.system.uninstall()
  }, [])

  const handleOpenInFinder = useCallback(() => {
    if (info?.dataDir) {
      window.api.system.openInFinder(info.dataDir)
    }
  }, [info?.dataDir])

  return (
    <div>
      <div className="max-w-lg space-y-6">
        {/* Version / Logo */}
        <div>
          <AppLogo size={64} className="mb-3" />
          <h3 className="text-lg font-semibold text-text-primary">
            TheraScript v{info?.version ?? '…'}
          </h3>
          <p className="text-sm text-text-tertiary">Open Source (MIT-Lizenz)</p>
        </div>

        <div className="space-y-2 text-sm text-text-secondary">
          <p>
            Transkription, Pseudonymisierung, Zusammenfassung und Suche laufen auf Ihrem Mac.
            Aufnahmen, Transkripte, PDFs und Zusammenfassungen übermittelt TheraScript nie von sich
            aus. Eine KI-Anwendung, die Sie selbst verbinden, kann freigegebene Inhalte an ihren
            Anbieter senden (siehe «{AI_DISCLOSURE_HEADING}»).
          </p>
          <p>
            Mit dem Internet verbindet sich TheraScript nur, um Sprachmodelle herunterzuladen (bei
            der Ersteinrichtung, beim Hinzufügen eines Modells und im Hintergrund, auch wenn die
            automatischen Updates ausgeschaltet sind: das Suchmodell mit rund 0.43&nbsp;GB, falls es
            noch fehlt, und ebenso das neue Standardmodell der Spracherkennung mit rund
            1.5&nbsp;GB), um nach neuen Versionen zu suchen (beim Start und alle 4 Stunden) und um
            Updates herunterzuladen — neue Versionen samt neuen Fassungen der Sprachmodelle,
            automatisch oder auf Klick (siehe Einstellungen → Updates). Dabei sehen die Anbieter
            Cloudflare und GitHub Ihre IP-Adresse, den Zeitpunkt und die abgerufene Datei.
            TheraScript sendet kein Konto, keine Kennung und keine Nutzungsdaten. Nach der
            Ersteinrichtung funktioniert TheraScript auch ohne Internet.
          </p>
        </div>

        {/* Pseudonymisierung — Erklärung der DSGVO-Terminologie (Issue #84 / Story H) */}
        <section
          id="pseudonymisierung"
          className="rounded-lg border border-border bg-surface-1 p-4"
        >
          <h4 className="mb-2 text-sm font-medium text-text-primary">
            Wie TheraScript Daten schützt
          </h4>
          <p className="mb-2 text-sm text-text-secondary">
            Erkannte personenbezogene Angaben werden durch typisierte Platzhalter ersetzt:{' '}
            <span className="whitespace-nowrap">[PERSON 1]</span>,{' '}
            <span className="whitespace-nowrap">[ORT 1]</span>,{' '}
            <span className="whitespace-nowrap">[DATUM 1]</span>. Die Erkennung kann Angaben
            übersehen; diese bleiben im Klartext stehen.
          </p>
          <p className="mb-2 text-sm text-text-secondary">
            DSGVO-rechtlich heisst das <span className="font-medium">Pseudonymisierung</span> — die
            Originaldaten bleiben lokal auf Ihrem Mac gespeichert; in der pseudonymisierten Ansicht
            und im dort kopierten Text stehen an ihrer Stelle die Platzhalter.
          </p>
          <p className="text-sm text-text-secondary">
            Echte Anonymisierung wäre, die Originale zu löschen — das machen wir bewusst nicht,
            damit Sie Korrekturen rückgängig machen und Sitzungen im Klartext lesen können.
          </p>
        </section>

        {/* KI-Anwendungen — Issue #267 */}
        <div className="rounded-lg border border-border bg-surface-1 p-4">
          <h4 className="mb-2 text-sm font-medium text-text-primary">{AI_DISCLOSURE_HEADING}</h4>
          <AiDisclosure />
        </div>

        {/* Quellcode */}
        <div>
          <h4 className="mb-1 text-sm font-medium text-text-secondary">Quellcode</h4>
          <button
            className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium text-text-secondary transition-colors hover:bg-surface-2"
            onClick={() => window.open('https://github.com/adbstyle/therascripter', '_blank')}
          >
            Auf GitHub ansehen
          </button>
        </div>

        {/* App-Datenverzeichnis */}
        <div>
          <h4 className="mb-1 text-sm font-medium text-text-secondary">App-Datenverzeichnis</h4>
          <div className="flex items-center gap-3">
            <p className="min-w-0 flex-1 truncate text-sm text-text-secondary">
              {info?.dataDir ?? '…'}
            </p>
            <button
              className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-sm font-medium text-text-secondary transition-colors hover:bg-surface-2 disabled:opacity-50"
              onClick={handleOpenInFinder}
              disabled={!info?.dataDir}
            >
              Öffnen
            </button>
          </div>
        </div>

        {/* Speicherverbrauch */}
        <div>
          <h4 className="mb-1 text-sm font-medium text-text-secondary">Speicherverbrauch</h4>
          {info ? (
            <div className="text-sm text-text-secondary">
              <p>App + Modelle: {formatBytes(info.storageModelsBytes)}</p>
              <p>Transkriptionsdaten: {formatBytes(info.storageSessionsBytes)}</p>
            </div>
          ) : (
            <p className="text-sm text-text-tertiary">Wird berechnet…</p>
          )}
        </div>

        {/* System */}
        <div>
          <h4 className="mb-1 text-sm font-medium text-text-secondary">System</h4>
          {info ? (
            <div className="text-sm text-text-secondary">
              <p>macOS: {info.osVersion}</p>
              <p>Chip: {info.chip}</p>
              <p>RAM: {info.totalMemoryGB} GB</p>
              <p>
                FileVault:{' '}
                {info.fileVaultActive === null
                  ? 'Unbekannt'
                  : info.fileVaultActive
                    ? '✓ Aktiv'
                    : '✗ Nicht aktiv'}
              </p>
            </div>
          ) : (
            <p className="text-sm text-text-tertiary">Wird geladen…</p>
          )}
        </div>

        {/* Kopieren — Issue #203 */}
        <div className="rounded-lg border border-border bg-surface-1 p-4">
          <h4 className="mb-1 text-sm font-medium text-text-secondary">Kopieren</h4>
          <p className="text-sm text-text-secondary">
            Kopiert wird immer die gewählte Ansicht. In «Pseudonymisiert» erscheinen
            pseudonymisierte Angaben als Platzhalter wie [PERSON 1]; was die Pseudonymisierung nicht
            erfasst hat, etwa übersehene oder selbst getippte Namen, bleibt stehen. In «Klartext»
            stehen an Stelle der Platzhalter die Originale. Beide Ansichten enthalten die Rollen
            zugeordneter Sprecher, auch selbst eingegebene.
          </p>
          <p className="mt-1 text-sm text-text-secondary">
            Kopierter Text verlässt Therascript über die Zwischenablage Ihres Macs. Andere Apps
            können ihn dort lesen, und macOS kann ihn an Ihre anderen Apple-Geräte weitergeben.
          </p>
          <p className="mt-1 text-sm text-text-secondary">
            «Als Datei kopieren» legt eine Sitzung oder ein Patientendossier als Markdown-Datei in
            die Zwischenablage. Für sie gilt dasselbe. Von den Angaben eines Patientendossiers
            enthält sie in «Pseudonymisiert» nur Diagnosen und Medikation, dazu die Rollen
            zugeordneter Sprecher, auch selbst eingegebene. Therascript behält nur die zuletzt
            kopierte Datei im Ordner ~/.therascript/export.
          </p>
        </div>

        {/* Daten info box */}
        <div className="rounded-lg border border-border bg-surface-1 p-4">
          <h4 className="mb-1 text-sm font-medium text-text-secondary">Daten</h4>
          <p className="text-sm text-text-secondary">
            Der Text Ihrer Sitzungen und PDF-Dokumente bleibt erhalten, bis Sie ihn selbst löschen.
          </p>
          <p className="mt-1 text-sm text-text-secondary">
            Audioaufnahmen und Original-PDFs werden frühestens 24&nbsp;Stunden nach erfolgreicher
            Verarbeitung gelöscht, sobald TheraScript das nächste Mal aufräumt (beim Start und alle
            6&nbsp;Stunden, solange die App läuft). Schlägt die Verarbeitung fehl, bleiben sie
            erhalten, bis Sie die Sitzung selbst löschen.
          </p>
          <p className="mt-1 text-sm text-text-secondary">
            Der Suchindex liegt nur lokal auf Ihrem Mac (bis ~0.7&nbsp;GB bei 2&apos;000 Sitzungen).
            Löschen Sie eine Sitzung oder eine Notiz, entfernt TheraScript auch ihre Einträge im
            Suchindex.
          </p>
          <p className="mt-1 text-sm text-text-secondary">
            Die Suche (⌘K) läuft auf Ihrem Mac; Suchanfragen in der App übermittelt TheraScript nie.
            Ausschnitte in den Treffern stehen immer im Klartext, auch in der pseudonymisierten
            Ansicht. Die fünf letzten Suchanfragen bleiben lokal gespeichert, bis Sie sie mit
            «Verlauf löschen» entfernen.
          </p>
          <p className="mt-1 text-sm text-text-secondary">
            Patientendossiers mit Stammdaten, Diagnosen, Medikation, Notiz, der Zuordnung der
            Sprecher sowie Personen mit ihrer Rolle bleiben lokal gespeichert, bis Sie sie löschen
            oder TheraScript vollständig entfernen. TheraScript nur in den Papierkorb zu legen,
            löscht sie nicht. Löschen Sie ein Patientendossier, löscht TheraScript die Sitzungen und
            PDF-Dokumente mit, die nur ihm zugeordnet sind; was auch einem anderen Dossier
            zugeordnet ist, bleibt erhalten. Dasselbe gilt für Notizen.
          </p>
          <p className="mt-1 text-sm text-text-secondary">
            Notizen sind reiner Text, den Sie oder eine KI-Anwendung mit Ihrer Freigabe schreiben;
            eine verbundene KI-Anwendung kann sie mit den passenden Rechten lesen und ändern, eine
            von Ihnen geschriebene oder geänderte erst, nachdem Sie sie pseudonymisiert haben.
            Notizen bleiben lokal gespeichert, bis Sie sie löschen oder TheraScript vollständig
            entfernen. Löschen Sie eine Sitzung oder ein PDF-Dokument, bleiben die daraus
            entstandenen Notizen erhalten. Löschen Sie ein Patientendossier, löscht TheraScript auch
            die Notizen, die nur ihm zugeordnet sind. Löschen Sie die KI-Verbindung, bleiben sie
            erhalten.
          </p>
          <p className="mt-1 text-sm text-text-secondary">
            Zu jeder KI-Verbindung speichert TheraScript lokal ein Zugriffsprotokoll: Zeitpunkt, Art
            des Zugriffs und die IDs der betroffenen Sitzungen, PDF-Dokumente, Notizen und
            Patientendossiers, nie den gelesenen, gesuchten oder geschriebenen Text. Es bleibt
            erhalten, bis Sie die Verbindung löschen oder TheraScript vollständig entfernen. Löschen
            Sie eine Sitzung, ein PDF-Dokument oder ein Patientendossier, zeigt das Protokoll Titel
            und Namen davon nicht mehr; der Zugriff selbst bleibt mit der ID vermerkt.
          </p>
          <p className="mt-1 text-sm text-text-secondary">
            Inhalte mit Aufbewahrungspflicht gehören weiterhin in Ihre rechtlich führende
            Praxissoftware.
          </p>
        </div>

        {/* Acknowledgments — mit Lizenzhinweisen (MIT/Apache verlangen den Text bei Weitergabe) */}
        <div>
          <h4 className="mb-2 text-sm font-medium text-text-secondary">Acknowledgments</h4>
          <AcknowledgmentList title="Software" items={SOFTWARE_ACKNOWLEDGMENTS} />
          <AcknowledgmentList title="Modelle" items={DISTRIBUTED_MODEL_ACKNOWLEDGMENTS} />
        </div>

        {/* Uninstall button */}
        <button
          className="rounded-lg border border-error-border px-4 py-2 text-sm font-medium text-error-text transition-colors hover:bg-error-bg"
          onClick={() => setShowUninstall(true)}
        >
          TheraScript vollständig entfernen
        </button>
      </div>

      {showUninstall && (
        <ConfirmDialog
          title="TheraScript vollständig entfernen"
          message="Alle Daten werden unwiderruflich gelöscht:"
          details={[
            'ML-Modelle (mehrere GB)',
            'Alle Transkriptionen und Audiodateien',
            'Alle Patientendossiers (Stammdaten, Diagnosen, Medikation, Notiz in den Stammdaten, Zuordnung der Sprecher sowie Personen mit ihrer Rolle)',
            'Alle Notizen, KI-Verbindungen mit Zugriffsprotokoll und die Einrichtung in KI-Anwendungen',
            'Suchindex und letzte Suchanfragen',
            'Sperrliste',
            'Einstellungen'
          ]}
          confirmLabel="Entfernen"
          destructive
          onConfirm={handleUninstall}
          onCancel={() => setShowUninstall(false)}
        />
      )}
    </div>
  )
}

function AcknowledgmentList({
  title,
  items
}: {
  title: string
  items: Acknowledgment[]
}): React.JSX.Element {
  return (
    <div className="mb-4">
      <p className="mb-1.5 text-xs font-medium tracking-wide text-text-tertiary uppercase">
        {title}
      </p>
      <div className="space-y-2">
        {items.map((item) => (
          <AcknowledgmentItem key={item.name} item={item} />
        ))}
      </div>
    </div>
  )
}

// Lizenztext erst beim Aufklappen rendern — sonst hängen alle Texte (~40 KB)
// bei jedem Besuch der Über-Seite im DOM.
function AcknowledgmentItem({ item }: { item: Acknowledgment }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <details
      className="rounded-lg border border-border bg-surface-1"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer px-3 py-2 text-sm">
        <span className="font-medium text-text-secondary">{item.name}</span>
        <span className="text-text-tertiary">
          {' '}
          — {item.description} · {item.license}
        </span>
      </summary>
      {open && (
        <pre className="max-h-64 overflow-y-auto border-t border-border px-3 py-2 text-xs whitespace-pre-wrap text-text-tertiary">
          {item.notice}
        </pre>
      )}
    </details>
  )
}
