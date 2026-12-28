/**
 * Was eine verbundene KI-Anwendung erhält, was sie ändern kann und wer entscheidet
 * (#267, ADR-012). Dieselben Aussagen stehen in README, website/index.html#faq-ki und
 * impressum.html#ki-verbindungen; privacy-statements.test.ts prüft alle Flächen.
 */
export const AI_DISCLOSURE_HEADING = 'KI-Anwendungen und Schutz Ihrer Daten'

/** Auch im Anfrage-Dialog und bei «Rechte ändern». */
export const AI_RESPONSIBILITY = {
  heading: 'Ihre Verantwortung',
  text: 'Sie entscheiden und verantworten selbst, ob Sie die KI-Anbindung in Ihrem Beruf und unter Ihrer Gesetzeslage einsetzen dürfen.'
}

export const AI_DISCLOSURE: readonly { heading: string; text: string }[] = [
  {
    heading: 'Nur mit Ihrer Freigabe',
    text: 'Ohne Ihre Freigabe gibt TheraScript keine Inhalte an eine KI-Anwendung heraus. Sie verbinden Claude Desktop oder Claude Code selbst (Einstellungen → KI-Verbindungen) und legen für jedes Patientendossier fest, ob die KI-Anwendung es lesen oder auch ändern darf.'
  },
  {
    heading: 'Was sie erhält',
    text: 'Aus freigegebenen Patientendossiers kann sie Zusammenfassungen, Transkripte, Notizen und die Rollen der Sprecher lesen, mit Platzhaltern an Stelle der erkannten Angaben. Diagnosen und Medikation erhält sie unverändert, so wie Sie sie erfasst haben. Dazu kommen Datum und Art der Einträge sowie die IDs von Einträgen, Notizen und Patientendossiers. Notizen sind reiner Text, den Sie oder eine KI-Anwendung schreiben. Eine Notiz, die Sie geschrieben oder deren Text Sie geändert haben, erhält die KI-Anwendung erst, nachdem Sie sie pseudonymisiert haben; eine Notiz, die eine KI-Anwendung angelegt hat, kann sie ohne diesen Schritt lesen, solange Sie ihren Text nicht ändern. Die KI-Anwendung liest eine Notiz nur, wenn sie alle Patientendossiers der Notiz lesen darf, und nie eine Notiz ohne Patientendossier. In Notizen verdeckt TheraScript zusätzlich zu den Platzhaltern die Begriffe der Sperrliste, Namen und Geburtsdatum aus den Stammdaten und selbst benannte Rollen der Personen ihrer Patientendossiers sowie Klartext, der in der Notiz selbst oder in den Einträgen dieser Patientendossiers durch einen Platzhalter ersetzt ist. Nicht heraus gibt TheraScript die Titel der Einträge, aus den Stammdaten Name, Geburtsdatum und Notiz sowie Audioaufnahmen und Original-PDFs.'
  },
  {
    heading: 'Verknüpfte Fachliteratur',
    text: 'Mit dem Leserecht für ein Patientendossier kann sie auch die Fachliteratur lesen und durchsuchen, die mit ihm oder einem seiner Einträge verknüpft ist. Das gilt auch für Leserechte, die Sie früher erteilt haben, und für Werke, die Sie später verknüpfen. Sie erhält Titel, Autor, Jahr, Inhaltsverzeichnis und den ganzen Text im Originalwortlaut: TheraScript pseudonymisiert Fachliteratur nicht und wendet die Sperrliste nicht darauf an. Stehen in einem Werk Angaben über Personen, gehen sie im Klartext mit. Andere Werke Ihrer Bibliothek und die Originaldateien gibt TheraScript nicht heraus. Einzelne Werke oder Verbindungen lassen sich nicht ausnehmen: Soll sie ein Werk nicht lesen, lösen Sie die Verknüpfung. Was sie schon gelesen hat, holt das nicht zurück.'
  },
  {
    heading: 'Was damit geschehen kann',
    text: 'Die KI-Anwendung kann alles, was sie liest, an ihren Anbieter senden, auch ins Ausland. Die Pseudonymisierung kann Angaben übersehen; diese gehen im Klartext mit, auch in Notizen und selbst benannten Sprecherrollen. Entfernen Sie in einer pseudonymisierten Notiz einen Platzhalter, kann die KI-Anwendung die Notiz weiterhin lesen. Was eine KI-Anwendung in eine Notiz schreibt, pseudonymisiert TheraScript nicht. In einer Notiz geht im Klartext mit, was weder durch einen Platzhalter ersetzt noch wie oben beschrieben verdeckt ist. Das gilt auch für Namen aus einer gelöschten Sitzung, die in einer Notiz ohne Platzhalter stehen: TheraScript verdeckt sie nur, wenn sie in der Sperrliste stehen oder in einem anderen Eintrag der Patientendossiers der Notiz ersetzt sind, und die KI-Anwendung liest die Notiz weiterhin. Neue Einträge eines freigegebenen Patientendossiers kann sie sofort nach der Pseudonymisierung lesen, noch bevor Sie sie durchgesehen haben.'
  },
  {
    heading: 'Wofür eine Freigabe gilt',
    text: 'Eine Freigabe gilt für alle Bereiche der KI-Anwendung, auch für ihre Sessions in der Cloud, die mit Ihrem Mac verbunden sind. Ist TheraScript in Claude Desktop eingerichtet, gelten dessen Rechte auch im Bereich «Code» der Claude-Desktop-App.'
  },
  {
    heading: 'Was sie ändern kann',
    text: 'Mit dem Recht zum Schreiben kann sie Zusammenfassungen und Transkripte ändern, Titel neu setzen, Einträge anderen Patientendossiers zuordnen, Zuordnungen lösen, Notizen ablegen und den Text von Notizen ändern, auch von Notizen, die Sie selbst geschrieben haben, wenn die KI-Anwendung alle Patientendossiers der Notiz ändern darf. TheraScript kennzeichnet geänderte Einträge nicht und macht Änderungen nicht rückgängig. Das Zugriffsprotokoll nennt die geänderten Einträge und Notizen, aber weder den früheren noch den neuen Text.'
  },
  {
    heading: 'Wovor Ihre Daten auf dem Mac geschützt sind',
    text: 'Andere Benutzerkonten ohne Administratorrechte können die gespeicherten Inhalte nicht öffnen. Ist FileVault aktiv, die Festplattenverschlüsselung von macOS, sind sie auf dem ausgeschalteten Mac ohne Passwort oder Wiederherstellungsschlüssel nicht lesbar. TheraScript selbst verschlüsselt sie nicht. Nicht geschützt sind sie vor Programmen, die unter Ihrem Benutzerkonto Dateien lesen dürfen: Diese können alle Daten von TheraScript im Klartext lesen, auch eine KI-Anwendung ohne Freigabe.'
  },
  AI_RESPONSIBILITY
]
