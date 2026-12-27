import { useCallback, useEffect, useState } from 'react'
import { Check, CircleHelp, TriangleAlert } from 'lucide-react'
import type { AboutInfo } from '../../../../shared/types'
import { AI_DISCLOSURE_HEADING } from '../../../../shared/ai/disclosure'
import { formatBytes } from '../../utils/formatBytes'
import { AiDisclosure } from '../ai/AiDisclosure'
import { ConfirmDialog } from '../ConfirmDialog'
import { Disclosure, SettingsRow, SubHeading } from './SettingsUi'
import { settingsButton, settingsButtonDanger } from './settingsStyles'

type Detail = 'internet' | 'protection' | 'ai' | 'copy' | 'retention'

/**
 * Einstellungen → Daten & Datenschutz. Die Aussagen hier sind öffentlich: mit
 * README, Website und Datenschutzerklärung im Gleichschritt halten.
 */
export default function DataPrivacySettings(): React.JSX.Element {
  const [info, setInfo] = useState<AboutInfo | null>(null)
  const [showUninstall, setShowUninstall] = useState(false)
  // Höchstens ein Abschnitt ist offen
  const [openDetail, setOpenDetail] = useState<Detail | null>(null)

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

  const detail = (id: Detail): { open: boolean; onToggle: () => void } => ({
    open: openDetail === id,
    onToggle: () => setOpenDetail((current) => (current === id ? null : id))
  })

  return (
    <div>
      <p className="mt-1 text-sm text-text-secondary">
        Transkription, Pseudonymisierung, Zusammenfassung und Suche laufen auf Ihrem Mac. Aufnahmen,
        Transkripte, PDFs und Zusammenfassungen übermittelt TheraScript nie von sich aus. Eine
        KI-Anwendung, die Sie selbst verbinden, kann freigegebene Inhalte an ihren Anbieter senden
        (siehe «{AI_DISCLOSURE_HEADING}»).
      </p>

      <SubHeading>Auf diesem Mac</SubHeading>
      <SettingsRow label="App-Datenverzeichnis" description={info?.dataDir ?? '…'}>
        <button
          type="button"
          className={settingsButton}
          onClick={handleOpenInFinder}
          disabled={!info?.dataDir}
        >
          Öffnen
        </button>
      </SettingsRow>
      <SettingsRow
        label="Speicherverbrauch"
        description={
          info
            ? [
                `App + Modelle: ${formatBytes(info.storageModelsBytes)}`,
                `Daten Ihrer Einträge: ${formatBytes(info.storageSessionsBytes)}`,
                ...(info.storageLiteratureBytes > 0
                  ? [`Fachliteratur: ${formatBytes(info.storageLiteratureBytes)}`]
                  : [])
              ].join(' · ')
            : 'Wird berechnet…'
        }
      />
      <SettingsRow label="FileVault" description="Festplattenverschlüsselung von macOS">
        {info && <FileVaultBadge active={info.fileVaultActive} />}
      </SettingsRow>

      <SubHeading>Im Detail</SubHeading>
      <Disclosure title="Internetverbindung" {...detail('internet')}>
        <p>
          Mit dem Internet verbindet sich TheraScript nur, um Sprachmodelle herunterzuladen (bei der
          Ersteinrichtung, beim Hinzufügen eines Modells und im Hintergrund, auch wenn die
          automatischen Updates ausgeschaltet sind: das Suchmodell mit rund 0.43&nbsp;GB, falls es
          noch fehlt, und ebenso das neue Standardmodell der Spracherkennung mit rund 1.5&nbsp;GB),
          um nach neuen Versionen zu suchen (beim Start und alle 4 Stunden) und um Updates
          herunterzuladen — neue Versionen samt neuen Fassungen der Sprachmodelle, automatisch oder
          auf Klick (siehe Einstellungen → Updates). Dabei sehen die Anbieter Cloudflare und GitHub
          Ihre IP-Adresse, den Zeitpunkt und die abgerufene Datei. TheraScript sendet kein Konto,
          keine Kennung und keine Nutzungsdaten. Nach der Ersteinrichtung funktioniert TheraScript
          auch ohne Internet.
        </p>
      </Disclosure>
      <Disclosure title="Wie TheraScript Daten schützt" {...detail('protection')}>
        <p>
          Erkannte personenbezogene Angaben werden durch typisierte Platzhalter ersetzt:{' '}
          <span className="whitespace-nowrap">[PERSON 1]</span>,{' '}
          <span className="whitespace-nowrap">[ORT 1]</span>,{' '}
          <span className="whitespace-nowrap">[DATUM 1]</span>. Die Erkennung kann Angaben
          übersehen; diese bleiben im Klartext stehen.
        </p>
        <p>
          DSGVO-rechtlich heisst das <span className="font-semibold">Pseudonymisierung</span> — die
          Originaldaten bleiben lokal auf Ihrem Mac gespeichert; in der pseudonymisierten Ansicht
          und im dort kopierten Text stehen an ihrer Stelle die Platzhalter.
        </p>
        <p>
          Echte Anonymisierung wäre, die Originale zu löschen — das machen wir bewusst nicht, damit
          Sie Korrekturen rückgängig machen und Sitzungen im Klartext lesen können.
        </p>
      </Disclosure>
      <Disclosure title={AI_DISCLOSURE_HEADING} {...detail('ai')}>
        <AiDisclosure />
      </Disclosure>
      <Disclosure title="Kopieren" {...detail('copy')}>
        <p>
          Kopiert wird immer die gewählte Ansicht. In «Pseudonymisiert» erscheinen pseudonymisierte
          Angaben als Platzhalter wie [PERSON 1]; was die Pseudonymisierung nicht erfasst hat, etwa
          übersehene oder selbst getippte Namen, bleibt stehen. In «Klartext» stehen an Stelle der
          Platzhalter die Originale. Beide Ansichten enthalten die Rollen zugeordneter Sprecher,
          auch selbst eingegebene.
        </p>
        <p>
          Kopierter Text verlässt Therascript über die Zwischenablage Ihres Macs. Andere Apps können
          ihn dort lesen, und macOS kann ihn an Ihre anderen Apple-Geräte weitergeben.
        </p>
        <p>
          «Als Datei kopieren» legt eine Sitzung oder ein Patientendossier als Markdown-Datei in die
          Zwischenablage. Für sie gilt dasselbe. Von den Angaben eines Patientendossiers enthält sie
          in «Pseudonymisiert» nur Diagnosen und Medikation, dazu die Rollen zugeordneter Sprecher,
          auch selbst eingegebene. Therascript behält nur die zuletzt kopierte Datei im Ordner
          ~/.therascript/export.
        </p>
      </Disclosure>
      <Disclosure title="Aufbewahren und Löschen" {...detail('retention')}>
        <p>
          Der Text Ihrer Sitzungen und PDF-Dokumente bleibt erhalten, bis Sie ihn selbst löschen.
        </p>
        <p>
          Audioaufnahmen und Original-PDFs werden frühestens 24&nbsp;Stunden nach erfolgreicher
          Verarbeitung gelöscht, sobald TheraScript das nächste Mal aufräumt (beim Start und alle
          6&nbsp;Stunden, solange die App läuft). Schlägt die Verarbeitung fehl, bleiben sie
          erhalten, bis Sie die Sitzung selbst löschen.
        </p>
        <p>
          Der Suchindex liegt nur lokal auf Ihrem Mac (bis ~0.7&nbsp;GB bei 2&apos;000 Sitzungen).
          Löschen Sie eine Sitzung oder eine Notiz, entfernt TheraScript auch ihre Einträge im
          Suchindex.
        </p>
        <p>
          Die Suche (⌘K) läuft auf Ihrem Mac; Suchanfragen in der App übermittelt TheraScript nie.
          Ausschnitte in den Treffern stehen immer im Klartext, auch in der pseudonymisierten
          Ansicht. Die fünf letzten Suchanfragen bleiben lokal gespeichert, bis Sie sie mit «Verlauf
          löschen» entfernen.
        </p>
        <p>
          Patientendossiers mit Stammdaten, Diagnosen, Medikation, Notiz, der Zuordnung der Sprecher
          sowie Personen mit ihrer Rolle bleiben lokal gespeichert, bis Sie sie löschen oder
          TheraScript vollständig entfernen. TheraScript nur in den Papierkorb zu legen, löscht sie
          nicht. Löschen Sie ein Patientendossier, löscht TheraScript die Sitzungen und
          PDF-Dokumente mit, die nur ihm zugeordnet sind; was auch einem anderen Dossier zugeordnet
          ist, bleibt erhalten. Dasselbe gilt für Notizen.
        </p>
        <p>
          Notizen sind reiner Text, den Sie oder eine KI-Anwendung mit Ihrer Freigabe schreiben;
          eine verbundene KI-Anwendung kann sie mit den passenden Rechten lesen und ändern, eine von
          Ihnen geschriebene oder geänderte erst, nachdem Sie sie pseudonymisiert haben. Notizen
          bleiben lokal gespeichert, bis Sie sie löschen oder TheraScript vollständig entfernen.
          Löschen Sie eine Sitzung oder ein PDF-Dokument, bleiben die daraus entstandenen Notizen
          erhalten. Löschen Sie ein Patientendossier, löscht TheraScript auch die Notizen, die nur
          ihm zugeordnet sind. Löschen Sie die KI-Verbindung, bleiben sie erhalten.
        </p>
        <p>
          Zu jeder KI-Verbindung speichert TheraScript lokal ein Zugriffsprotokoll: Zeitpunkt, Art
          des Zugriffs und die IDs der betroffenen Sitzungen, PDF-Dokumente, Notizen, Werke der
          Fachliteratur und Patientendossiers, nie den gelesenen, gesuchten oder geschriebenen Text.
          Es bleibt erhalten, bis Sie die Verbindung löschen oder TheraScript vollständig entfernen.
          Löschen Sie eine Sitzung, ein PDF-Dokument oder ein Patientendossier oder entfernen Sie
          ein Werk, zeigt das Protokoll Titel und Namen davon nicht mehr; der Zugriff selbst bleibt
          mit der ID vermerkt.
        </p>
        <p>
          Fachliteratur, die Sie ablegen, kopiert TheraScript auf Ihren Mac. Originaldatei und Text
          bleiben lokal gespeichert, bis Sie das Werk entfernen oder TheraScript vollständig
          entfernen. Der Text wird nicht pseudonymisiert. Die 24-Stunden-Frist für Original-PDFs
          gilt für Fachliteratur nicht. Löschen Sie ein Patientendossier, eine Sitzung oder ein
          PDF-Dokument, bleibt verknüpfte Fachliteratur erhalten.
        </p>
        <p>
          Inhalte mit Aufbewahrungspflicht gehören weiterhin in Ihre rechtlich führende
          Praxissoftware.
        </p>
      </Disclosure>

      <SettingsRow
        label="TheraScript vollständig entfernen"
        description="Löscht Ihre Daten, die Modelle und die Einstellungen unwiderruflich."
        className="mt-6 border-b-0"
      >
        <button
          type="button"
          className={settingsButtonDanger}
          onClick={() => setShowUninstall(true)}
        >
          Entfernen …
        </button>
      </SettingsRow>

      {showUninstall && (
        <ConfirmDialog
          title="TheraScript vollständig entfernen"
          message="Alle Daten werden unwiderruflich gelöscht:"
          details={[
            'ML-Modelle (mehrere GB)',
            'Alle Einträge und Audiodateien',
            'Alle Patientendossiers (Stammdaten, Diagnosen, Medikation, Notiz in den Stammdaten, Zuordnung der Sprecher sowie Personen mit ihrer Rolle)',
            'Alle Notizen, KI-Verbindungen mit Zugriffsprotokoll und die Einrichtung in KI-Anwendungen',
            'Fachliteratur (Originaldateien und Text)',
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

function FileVaultBadge({ active }: { active: boolean | null }): React.JSX.Element {
  const [Icon, label, style, iconStyle] =
    active === null
      ? [CircleHelp, 'Unbekannt', 'border-border bg-surface-2 text-text-secondary', '']
      : active
        ? [Check, 'Aktiv', 'border-border bg-surface-2 text-text-primary', 'text-success']
        : [
            TriangleAlert,
            'Nicht aktiv',
            'border-warning-border bg-warning-bg text-warning-text',
            'text-warning'
          ]
  return (
    <span
      className={`inline-flex h-5 shrink-0 items-center gap-1 rounded-full border px-2 text-xs ${style}`}
    >
      <Icon className={`h-3 w-3 ${iconStyle}`} strokeWidth={2.25} aria-hidden />
      {label}
    </span>
  )
}
