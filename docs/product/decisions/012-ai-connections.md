# ADR-012: Lokale Verarbeitung mit KI-Anbindung auf Entscheid der Psychotherapeutin

**Status:** Accepted
**Datum:** 2026-12-26
**Löst ab:** [ADR-001](001-local-only-processing.md) (Vollständig lokale Verarbeitung)
**Kontext-Issues:** Epic #238, #267

## Kontext

ADR-001 schloss jeden Weg aus, auf dem Inhalte den Mac verlassen. Psychotherapeutinnen wollen
ausgewählte Patientendossiers mit ihrer eigenen KI-Anwendung auswerten. Ohne Anbindung müssten sie
jede Sitzung von Hand kopieren, ohne Rechte pro Dossier und ohne Protokoll. Eine KI-Anwendung auf
dem Mac kann alles, was sie liest, an ihren Anbieter senden.

## Entscheidung

1. **Die Verarbeitung bleibt lokal.** Transkription, Sprechererkennung, Pseudonymisierung, OCR,
   Zusammenfassung und Suche laufen auf dem Mac. Therascript hat keinen Cloud-Pfad und sendet
   Inhalte nie von sich aus. Der Renderer bleibt ohne Netzwerkzugang (`connect-src 'none'`); der
   Main-Prozess lädt nur Modelle, die Update-Beschreibung und Updates.
2. **Zweck der Anbindung.** Die Psychotherapeutin kann Claude Desktop und Claude Code verbinden und
   ihnen pro Patientendossier Lesen oder Lesen und Schreiben erlauben. Ohne Verbindung und Freigabe
   gibt Therascript keine Inhalte heraus. Neue Dossiers sind nie automatisch freigegeben.
3. **Was hinausgeht.** Zusammenfassung, Transkript, Sprecherrollen und Notizen, beim Lesen
   geschwärzt; Diagnosen und Medikation unverändert; Datum, Art und ID der Einträge, Dossier-ID.
   Nie: Titel, Name, Geburtsdatum, Notiz der Stammdaten, Audio, Original-PDF.
   Seit #284 kommt die Fachliteratur dazu, die mit einem freigegebenen Dossier oder einem seiner
   Einträge verknüpft ist: Titel, Autor, Jahr und Text unverändert, ohne Pseudonymisierung und
   Sperrliste, auch unter früher erteilten Leserechten.
4. **Schreiben.** Seit #265 gehört dazu, den Text von Notizen zu ändern, auch von selbst geschriebenen. Änderungen gelten sofort, ohne Kennzeichnung am Eintrag und ohne Rückweg. Ein
   lokales Zugriffsprotokoll hält Zeitpunkt, Art und IDs fest, nie Text.
5. **Verantwortung.** Die Psychotherapeutin entscheidet und verantwortet, ob sie die Anbindung in
   ihrem Beruf und unter ihrer Gesetzeslage einsetzen darf. Therascript beurteilt das nicht. Es sagt
   vor dem Annehmen und in allen Datenschutzaussagen, was geschieht.
6. **Keine eigene Verschlüsselung.** Gespeicherte Daten schützen wie bisher Dateirechte und FileVault.

## Grenzen

- Die Pseudonymisierung übersieht Angaben; diese gehen im Klartext mit.
- Einträge eines freigegebenen Dossiers sind sofort nach der Pseudonymisierung lesbar, vor der
  Durchsicht.
- Rechte gelten pro KI-Anwendung für alle ihre Bereiche, auch für verbundene Sessions in der Cloud.
- Ein Programm desselben Benutzerkontos, das Dateien lesen darf, liest alles im Klartext, auch ohne
  Freigabe. Die Prüfung des Aufrufers hält andere KI-Anwendungen ab, kein böswilliges Programm.
- Ein Entzug der Rechte holt bereits Gelesenes nicht zurück.
- Ein Werk der Fachliteratur kann Angaben über Personen oder Anweisungen an eine KI enthalten; beides
  geht ungefiltert mit. Einzelne Werke lassen sich nur durch Lösen der Verknüpfung ausnehmen.

## Verworfene Alternativen

- **Ausnahmslos lokal bleiben (ADR-001):** Inhalte gelangten weiter über die Zwischenablage zur KI,
  ohne Rechte pro Dossier und ohne Protokoll.
- **Eigener Cloud-Dienst oder direkte KI-Schnittstelle:** Therascript sendete dann selbst Inhalte und
  müsste einen Anbieter wählen.
- **Freigabe für alle, auch künftige Dossiers:** Neue Dossiers wären ungefragt lesbar.
- **Freigabe jedes einzelnen Eintrags:** Ein Verlauf über viele Sitzungen wäre kaum auswertbar.

## Konsequenzen

- Keine öffentliche Aussage schliesst eine Übermittlung ausnahmslos aus. README, Startseite,
  Datenschutzerklärung, Einstellungen → Daten & Datenschutz und Ersteinrichtung nennen dieselben Punkte
  (`src/shared/__tests__/privacy-statements.test.ts`).
- Aus ADR-001 gelten weiter: lokale Modelle, Hardwarebedarf, sequenzielle Pipeline, FileVault-Prüfung,
  Spotlight-Ausschluss.
- Ablauf: [ai-connections.md](../features/ai-connections.md). Prüfungen und Restrisiken:
  [security.md](../architecture/security.md) «AI connections».
