import { AI_CLIENTS, type AiClientKey } from '../../../../shared/ai/clients'
import type { AiAccessObjects } from '../../../../shared/types/AiAccess'
import type { AiAppState } from '../../../../shared/types/AiConnection'
import { pluralize } from '../../utils/dossierFormat'

/** Alle Texte der KI-Verbindungen (#260) an einer Stelle. */

const label = (client: AiClientKey): string => AI_CLIENTS[client].label

/** Der Satz, den der USER in der KI-Anwendung absendet. */
export const AI_CONNECT_SENTENCE =
  'Verbinde dich mit Therascript und zeig mir meine Patientendossiers.'

const NOT_IN_APPLICATIONS =
  'Therascript liegt nicht im Programme-Ordner. Ziehen Sie Therascript in den Ordner «Programme» und öffnen Sie es von dort neu. Danach können Sie es hier einrichten.'

export const AI_PAGE_TEXTS = {
  intro:
    'Verbinden Sie eine KI-Anwendung auf diesem Mac mit Therascript. Sie legen für jedes Patientendossier fest, ob die KI-Anwendung es gar nicht, nur lesen oder lesen und schreiben darf.',
  loading: 'Wird geladen…',
  loadFailed: 'Die KI-Verbindungen konnten nicht geladen werden.',
  retry: 'Erneut versuchen'
}

/** Was an die KI-Anwendung geht; `dossiers` benennt die betroffenen Patientendossiers. */
const dataNotice = (client: AiClientKey, dossiers: string): string => {
  const app = label(client)
  return `Diagnosen und Medikation ${dossiers} gehen unverändert an ${app}, ebenso Klartext-Angaben, die in Sitzungen, PDF-Dokumenten, Notizen und selbst benannten Sprecherrollen nicht erkannt wurden. Titel der Einträge, Name, Geburtsdatum und Ihre Notiz aus den Stammdaten gibt Therascript nicht heraus. ${app} kann alles, was es liest, an seinen Anbieter senden, auch ins Ausland. Neue Einträge dieser Patientendossiers kann ${app} sofort lesen, noch bevor Sie sie durchgesehen haben.`
}

export const AI_REQUEST_TEXTS = {
  title: (client: AiClientKey): string => `${label(client)} möchte sich mit Therascript verbinden`,
  openCount: (count: number): string => `${count} Anfragen offen:`,
  goTo: (client: AiClientKey): string => `Zur Anfrage von ${label(client)}`,
  askedToo: (client: AiClientKey): string =>
    `${label(client)} fragt ebenfalls an. Alle offenen Anfragen stehen oben auf dieser Seite.`,
  noConnection: (client: AiClientKey): string =>
    `Für ${label(client)} besteht noch keine Verbindung.`,
  hasConnection: (client: AiClientKey, name: string): string =>
    `Für ${label(client)} besteht bereits die Verbindung «${name}». Wenn Sie annehmen, läuft sie mit dem Namen und den Rechten von hier weiter.`,
  nameLabel: 'Name für die Verbindung',
  nameEmpty: 'Geben Sie der Verbindung einen Namen.',
  nameInvalid: 'Der Name enthält unzulässige Zeichen.',
  nameTaken: (name: string): string =>
    `Eine andere Verbindung trägt bereits den Namen «${name}». Wählen Sie einen anderen.`,
  rightsHeading: 'Rechte pro Patientendossier',
  beforeHeading: 'Bevor Sie annehmen',
  dataHeading: 'Was an die KI-Anwendung geht',
  data: (client: AiClientKey): string => dataNotice(client, 'der gewählten Patientendossiers'),
  literatureHeading: 'Verknüpfte Fachliteratur',
  literature: (client: AiClientKey): string =>
    `Mit dem Leserecht für ein Patientendossier kann ${label(client)} auch die Fachliteratur lesen, die mit ihm oder einem seiner Einträge verknüpft ist, auch künftig verknüpfte. ${label(client)} erhält sie im Originalwortlaut, ohne Pseudonymisierung und ohne Sperrliste.`,
  writeHeading: 'Was beim Schreiben geschieht',
  write: (client: AiClientKey): string =>
    `Mit dem Recht zum Schreiben kann ${label(client)} Titel, Zusammenfassung und Text von Sitzungen und PDF-Dokumenten ändern sowie Notizen ablegen und ihren Text ändern. Dabei kann Text unwiderruflich verloren gehen. Therascript kennzeichnet geänderte Einträge nicht und macht Änderungen nicht rückgängig. ${label(client)} kann ausserdem Einträge anderen Patientendossiers zuordnen, auch solchen, die andere Verbindungen lesen dürfen, und Zuordnungen lösen.`,
  scopeHeading: 'Für wen die Rechte gelten',
  scope: (client: AiClientKey): string =>
    client === 'claude-desktop'
      ? `Die Rechte gelten nur für diese Verbindung, und zwar für alle Bereiche von ${label(client)}, auch für Sessions in der Cloud, die mit Ihrem Mac verbunden sind. Sie gelten auch für den Bereich «Code» in der Desktop-App.`
      : `Die Rechte gelten nur für diese Verbindung, und zwar für ${label(client)}, auch für Sessions in der Cloud, die mit Ihrem Mac verbunden sind. Im Bereich «Code» der Claude-Desktop-App gelten stattdessen die Rechte von Claude Desktop, falls Therascript auch dort eingerichtet ist.`,
  filesHeading: 'Wovor diese Rechte nicht schützen',
  files:
    'Ein Programm, das Dateien auf Ihrem Mac lesen darf, kann alle Daten von Therascript im Klartext lesen. Das gilt auch für eine KI-Anwendung.',
  accept: 'Annehmen',
  decline: 'Ablehnen',
  accepted: (client: AiClientKey, name: string): string =>
    `Verbindung «${name}» gespeichert. ${label(client)} hat jetzt die gewählten Rechte.`,
  declined: 'Anfrage abgelehnt.',
  declinedKeeps: (name: string): string =>
    `Anfrage abgelehnt. Die bestehende Verbindung «${name}» gilt unverändert weiter.`,
  gone: (client: AiClientKey): string => `Die Anfrage von ${label(client)} ist nicht mehr offen.`,
  acceptFailed:
    'Die Anfrage konnte nicht angenommen werden. Ihre Eingaben bleiben erhalten. Bitte versuchen Sie es erneut.',
  declineFailed: 'Die Anfrage konnte nicht abgelehnt werden. Bitte versuchen Sie es erneut.'
}

export const AI_RIGHTS_TEXTS = {
  tableLabel: 'Rechte pro Patientendossier',
  name: 'Patientendossier',
  dossierId: 'Dossier-ID',
  read: 'Lesen',
  write: 'Schreiben',
  all: 'Alle',
  allRead: 'Alle Patientendossiers lesen',
  allWrite: 'Alle Patientendossiers schreiben',
  readOne: (dossier: string): string => `Lesen: ${dossier}`,
  writeOne: (dossier: string): string => `Schreiben: ${dossier}`,
  hint: 'Schreiben gibt es nur zusammen mit Lesen: Schreiben ankreuzen gibt beides, Lesen abwählen entzieht beides. «Alle» gilt nur für die Patientendossiers, die es jetzt gibt.',
  loading: 'Patientendossiers werden geladen…',
  loadFailed:
    'Die Patientendossiers konnten nicht geladen werden. Annehmen ist erst möglich, wenn sie angezeigt werden.',
  empty:
    'Noch keine Patientendossiers. Sie können die Verbindung trotzdem annehmen. Sie gibt dann auf kein Patientendossier Zugriff.'
}

export const AI_CONNECTION_TEXTS = {
  heading: 'Verbindungen',
  empty: 'Keine Verbindung vorhanden.',
  counts: (readable: number, writable: number): string =>
    `Patientendossiers: ${readable} lesbar, ${writable} schreibbar`,
  editRights: 'Rechte ändern',
  rename: 'Umbenennen',
  delete: 'Löschen',
  actionLabel: (action: string, name: string): string => `${action}: ${name}`,
  moreActions: (name: string): string => `Weitere Aktionen für ${name}`,
  requestOpen: (client: AiClientKey): string =>
    `${label(client)} fragt gerade an. Wenn Sie hier etwas ändern, beginnt das Formular der Anfrage oben neu mit diesem Stand.`,
  rightsOf: (name: string): string => `Rechte von «${name}»`,
  beforeHeading: 'Bevor Sie Rechte geben',
  data: (client: AiClientKey): string =>
    dataNotice(client, 'der Patientendossiers, die diese Verbindung lesen darf,'),
  immediate: 'Änderungen gelten sofort.',
  loadFailed:
    'Die Patientendossiers konnten nicht geladen werden. Die bestehenden Rechte gelten weiter.',
  noDossiers: 'Noch keine Patientendossiers.',
  rightsFailed:
    'Die Rechte konnten nicht gespeichert werden. Es gelten die angezeigten Rechte. Bitte versuchen Sie es erneut.',
  renameTitle: 'Verbindung umbenennen',
  newName: 'Neuer Name',
  save: 'Speichern',
  cancel: 'Abbrechen',
  renamed: (name: string): string => `Name geändert in «${name}».`,
  renameFailed: 'Der Name konnte nicht gespeichert werden. Bitte versuchen Sie es erneut.',
  gone: 'Diese Verbindung besteht nicht mehr.',
  deleteTitle: (name: string): string => `Verbindung «${name}» löschen?`,
  deleteConfirm: 'Verbindung löschen',
  deleteText: (
    client: AiClientKey,
    {
      staysSetUp,
      requestOpen,
      desktopRightsApply
    }: { staysSetUp: boolean; requestOpen: boolean; desktopRightsApply: boolean }
  ): string =>
    [
      `${label(client)} kann danach über diese Verbindung nicht mehr auf Patientendossiers zugreifen.`,
      'Das Zugriffsprotokoll dieser Verbindung wird ebenfalls gelöscht.',
      'Bereits abgelegte Notizen bleiben erhalten.',
      staysSetUp
        ? `Therascript bleibt in ${label(client)} eingerichtet, und ${label(client)} kann erneut eine Verbindung anfragen.`
        : '',
      requestOpen ? 'Die offene Anfrage verfällt.' : '',
      desktopRightsApply
        ? 'Im Bereich «Code» der Claude-Desktop-App gelten weiterhin die Rechte von Claude Desktop.'
        : ''
    ]
      .filter(Boolean)
      .join(' '),
  deleted: (name: string): string => `Verbindung «${name}» gelöscht.`,
  deleteFailed:
    'Die Verbindung konnte nicht gelöscht werden. Sie gilt weiter. Bitte versuchen Sie es erneut.'
}

/** Art eines Zugriffs; die Grundform behauptet keinen Erfolg. */
export const AI_ACCESS_KINDS: Record<string, { label: string; writes?: true }> = {
  verbindung_anfragen: { label: 'Verbindung anfragen' },
  dossiers_auflisten: { label: 'Patientendossiers auflisten' },
  stammdaten_lesen: { label: 'Diagnosen und Medikation lesen' },
  eintraege_auflisten: { label: 'Einträge mit Zusammenfassung auflisten' },
  eintrag_lesen: { label: 'Eintrag lesen' },
  eintraege_durchsuchen: { label: 'Einträge durchsuchen' },
  notizen_lesen: { label: 'Notizen lesen' },
  eintrag_aendern: { label: 'Eintrag ändern', writes: true },
  eintrag_zuordnen: { label: 'Eintrag zuordnen', writes: true },
  zuordnung_loesen: { label: 'Zuordnung lösen', writes: true },
  notiz_ablegen: { label: 'Notiz ablegen', writes: true },
  notiz_aendern: { label: 'Notiz ändern', writes: true },
  literatur_auflisten: { label: 'Verknüpfte Fachliteratur auflisten' },
  literatur_inhaltsverzeichnis: { label: 'Inhaltsverzeichnis lesen' },
  literatur_lesen: { label: 'Fachliteratur lesen' },
  literatur_durchsuchen: { label: 'Fachliteratur durchsuchen' }
}

/** Zugriffsprotokoll (#266). */
export const AI_ACCESS_TEXTS = {
  button: 'Zugriffsprotokoll',
  heading: (name: string): string => `Zugriffsprotokoll von «${name}»`,
  intro:
    'Hier steht jeder Zugriff über diese Verbindung, der neueste zuerst: mit den Einträgen, Notizen, Werken der Fachliteratur und Patientendossiers, zu denen die KI-Anwendung Angaben erhalten oder die sie geändert hat. Bei einer Suche sind das die Einträge oder Werke mit Treffern. Bei Fachliteratur steht dabei, ob die KI-Anwendung Inhalt daraus erhalten hat. Gelesene, gesuchte und geschriebene Texte hält Therascript hier nicht fest. Das Protokoll bleibt, bis Sie die Verbindung löschen.',
  empty: 'Noch kein Zugriff.',
  loading: 'Wird geladen…',
  loadFailed: 'Das Zugriffsprotokoll konnte nicht geladen werden.',
  retry: 'Erneut versuchen',
  newer: 'Neuere Zugriffe',
  older: 'Ältere Zugriffe',
  otherKind: 'Anderer Zugriff',
  changed: 'Geändert:',
  received: 'Angaben erhalten zu:',
  unchanged: 'Nichts geändert. Angaben erhalten zu:',
  none: 'Keine Inhalte erhalten oder geändert.',
  deletedEntry: 'Gelöschter Eintrag',
  deletedNote: 'Gelöschte Notiz',
  deletedDossier: (publicId: string): string => `Gelöschtes Patientendossier (${publicId})`,
  note: (createdAt: string): string => `Notiz vom ${createdAt}`,
  removedWork: 'Entferntes Werk',
  workText: (label: string): string => `Inhalt aus: ${label}`,
  workInfo: (label: string): string => `Nur Titel, Autor, Jahr und Zustand: ${label}`,
  counts: ({ entries, dossiers, notes, works, workInfos }: AiAccessObjects): string => {
    const count = (ids: string[] | undefined, one: string, many: string): string =>
      ids?.length ? pluralize(ids.length, one, many) : ''
    return [
      count(entries, 'Eintrag', 'Einträge'),
      count(dossiers, 'Patientendossier', 'Patientendossiers'),
      count(notes, 'Notiz', 'Notizen'),
      count([...(works ?? []), ...(workInfos ?? [])], 'Werk', 'Werke')
    ]
      .filter(Boolean)
      .join(', ')
  }
}

/** Wo die Person die Einstellungsdatei findet. */
const CONFIG_FILES: Record<AiClientKey, string> = {
  'claude-desktop':
    '«Library/Application Support/Claude/claude_desktop_config.json» in Ihrem Benutzerordner',
  'claude-code':
    '«.claude.json» in Ihrem Benutzerordner (bei älteren Installationen «.claude/.config.json»)'
}

export const AI_SETUP_TEXTS = {
  heading: 'So verbinden Sie eine KI-Anwendung',
  setUpTitle: 'Therascript in der KI-Anwendung einrichten',
  setUpText:
    'Therascript trägt sich in ihre Einstellungen ein. Zugriff auf Patientendossiers erhält sie dadurch noch nicht.',
  appsLabel: 'KI-Anwendungen auf diesem Mac',
  restartTitle: 'KI-Anwendung neu starten',
  restartText:
    'Beenden Sie Claude Desktop ganz und öffnen Sie es wieder. In Claude Code starten Sie eine neue Session.',
  sentenceTitle: 'Diesen Satz in einen Chat einfügen und senden',
  copy: 'Satz kopieren',
  copied: 'Kopiert',
  copiedStatus: 'Satz kopiert',
  copyFailed: 'Der Satz konnte nicht kopiert werden. Bitte markieren und kopieren Sie ihn selbst.',
  rightsTitle: 'Hier die Rechte festlegen',
  rightsText: 'Therascript öffnet sich mit der Anfrage.',
  notInApplications: NOT_IN_APPLICATIONS,
  setUp: 'Einrichten',
  setUpAgain: 'Erneut einrichten',
  remove: 'Entfernen',
  actionLabel: (action: string, client: AiClientKey): string => `${action}: ${label(client)}`,
  status: (
    client: AiClientKey,
    state: AiAppState,
    connectionName: string | null,
    requestOpen: boolean
  ): string => {
    const remaining = connectionName ? ` Die Verbindung «${connectionName}» besteht noch.` : ''
    if (state === 'absent') return `Auf diesem Mac nicht gefunden.${remaining}`
    if (state === 'unreadable') {
      return `Die Einstellungsdatei von ${label(client)} lässt sich nicht lesen. Therascript ändert sie nicht. Korrigieren Sie die Datei ${CONFIG_FILES[client]} und öffnen Sie diese Seite erneut.`
    }
    if (state === 'other-copy') return 'Eingerichtet für eine andere Kopie von Therascript.'
    if (state === 'not-set-up') return `Nicht eingerichtet.${remaining}`
    if (requestOpen) return 'Eingerichtet, Anfrage offen.'
    return connectionName
      ? `Eingerichtet, verbunden als «${connectionName}».`
      : 'Eingerichtet, noch nicht verbunden.'
  },
  setUpDone: (client: AiClientKey): string =>
    client === 'claude-code'
      ? 'Therascript ist in Claude Code eingerichtet. Starten Sie dort eine neue Session.'
      : `Therascript ist in ${label(client)} eingerichtet. Beenden Sie ${label(client)} ganz und öffnen Sie es wieder.`,
  setUpFailed: (
    client: AiClientKey,
    reason: 'not-in-applications' | 'app-absent' | 'unreadable' | 'write-failed'
  ): string => {
    switch (reason) {
      case 'not-in-applications':
        return NOT_IN_APPLICATIONS
      case 'app-absent':
        return `${label(client)} wurde auf diesem Mac nicht gefunden.`
      case 'unreadable':
        return `Die Einstellungsdatei von ${label(client)} lässt sich nicht lesen. Therascript hat nichts geändert.`
      case 'write-failed':
        return `Die Einstellungsdatei von ${label(client)} liess sich nicht speichern. Bitte versuchen Sie es erneut.`
    }
  },
  removeFailed: (client: AiClientKey, reason: 'unreadable' | 'write-failed'): string =>
    reason === 'unreadable'
      ? `Die Einstellungsdatei von ${label(client)} lässt sich nicht lesen. Therascript hat nichts geändert.`
      : `Die Einstellungsdatei von ${label(client)} liess sich nicht speichern. Bitte versuchen Sie es erneut.`,
  actionFailed: 'Das hat nicht geklappt. Bitte versuchen Sie es erneut.',
  removed: (client: AiClientKey, connectionName: string | null): string =>
    connectionName
      ? `Therascript aus ${label(client)} entfernt und Verbindung «${connectionName}» gelöscht.`
      : `Therascript aus ${label(client)} entfernt.`,
  confirmTitle: (client: AiClientKey): string => `Therascript aus ${label(client)} entfernen?`,
  confirmText: (client: AiClientKey, name: string | null, requestOpen: boolean): string =>
    [
      name
        ? `Damit löschen Sie auch die Verbindung «${name}» mit ihren Rechten und ihrem Zugriffsprotokoll.`
        : 'Damit löschen Sie auch die Verbindung mit ihren Rechten und ihrem Zugriffsprotokoll.',
      `${label(client)} kann danach nicht mehr auf Patientendossiers zugreifen.`,
      'Bereits abgelegte Notizen bleiben erhalten.',
      requestOpen ? 'Die offene Anfrage verfällt.' : ''
    ]
      .filter(Boolean)
      .join(' '),
  confirm: 'Entfernen und löschen'
}
