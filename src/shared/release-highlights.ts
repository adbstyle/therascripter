/**
 * Neuerungs-Texte pro Version (Issue #151), in der App mitgeliefert und damit
 * ohne Internet lesbar. Für jede neue Version VOR dem Release hier einen Eintrag
 * ergänzen, sonst bricht `scripts/release.sh` ab (Issue #152).
 *
 * Regeln: 1–3 Einträge, Sie-Form, Schweizer Rechtschreibung, Begriffe der
 * Oberfläche, keine Zusicherung zu Datenschutz- oder Erkennungsqualität, keine
 * Patientendaten.
 */

export const HIGHLIGHT_KINDS = ['feature', 'improvement', 'fix'] as const
export type HighlightKind = (typeof HIGHLIGHT_KINDS)[number]

export const HIGHLIGHT_KIND_LABELS: Record<HighlightKind, string> = {
  feature: 'Neu',
  improvement: 'Verbessert',
  fix: 'Behoben'
}

export interface Highlight {
  kind: HighlightKind
  title: string
  text: string
}

export interface ReleaseHighlights {
  version: string
  entries: Highlight[]
}

export const MAX_HIGHLIGHTS_PER_RELEASE = 3
/** Verlauf: die installierte Version und die vier davor. */
export const HIGHLIGHT_HISTORY_LENGTH = 5

export const RELEASE_HIGHLIGHTS: ReleaseHighlights[] = [
  {
    version: '0.20.0',
    entries: [
      {
        kind: 'feature',
        title: 'Übersichten durchsuchen und filtern',
        text: 'Unter «Einträge», «Patientendossiers» und «Fachliteratur» suchen, filtern und sortieren Sie direkt in der Liste, Einträge zum Beispiel nach Patientendossier, Zeitraum oder Stand.'
      },
      {
        kind: 'improvement',
        title: 'Mehr auf einen Blick',
        text: 'Die Übersichten zeigen kompakte Zeilen statt Karten. Neues erfassen Sie über das blaue «+», Aktionen wie Zuordnen oder Löschen finden Sie im Menü «…» jeder Zeile. Die Zusammenfassung lesen Sie im geöffneten Eintrag.'
      },
      {
        kind: 'feature',
        title: 'Von der Pseudonymisierung zur Textstelle',
        text: 'Klicken Sie in der Übersicht rechts auf eine Pseudonymisierung, springt TheraScript zur Stelle im Text. Mit den Pfeilen gehen Sie von einer Stelle zur nächsten.'
      }
    ]
  },
  {
    version: '0.19.0',
    entries: [
      {
        kind: 'feature',
        title: 'Auf der offenen Seite suchen',
        text: 'Mit ⌘F suchen Sie Text auf der offenen Seite, zum Beispiel in einem Transkript. Alle Treffer sind gelb markiert, der aktuelle orange, und mit den Pfeilen springen Sie von einem zum nächsten.'
      },
      {
        kind: 'improvement',
        title: 'Suchfenster in der Mitte',
        text: 'Das Suchfenster (⌘K) öffnet sich neu in der Mitte und behält seine Grösse, egal wie viele Treffer es zeigt.'
      }
    ]
  },
  {
    version: '0.18.0',
    entries: [
      {
        kind: 'improvement',
        title: 'Mehr Platz für den Inhalt',
        text: 'Die Leiste mit dem App-Namen ist weg. Titel, Knöpfe und die Reiter der Übersicht stehen neu auf einer Linie, die Reiter mit Symbol und Namen.'
      },
      {
        kind: 'feature',
        title: 'Kapitel in PDF-Fachliteratur',
        text: 'Hat ein PDF Lesezeichen, zeigt TheraScript sie im Reiter «Inhalt», und Sie springen direkt zum Kapitel. Bei bereits abgelegten PDFs wird das im Hintergrund ergänzt.'
      },
      {
        kind: 'improvement',
        title: 'KI-Anwendungen lesen grosse Werke gezielt',
        text: 'Verbundene KI-Anwendungen können bei verknüpfter Fachliteratur neu das Inhaltsverzeichnis abrufen und einzelne Kapitel oder Stellen lesen. Ganze Werke können sie weiterhin lesen.'
      }
    ]
  },
  {
    version: '0.17.0',
    entries: [
      {
        kind: 'improvement',
        title: 'Umschalter in der Seitenleiste',
        text: 'Zwischen «Pseudonymisiert» und «Klartext» wechseln Sie neu oben in der linken Seitenleiste. Für «Pseudonymisiert» steht überall der Hut mit Brille.'
      },
      {
        kind: 'improvement',
        title: 'Kopieren mit einem Knopf',
        text: 'Ein Klick kopiert den Text, über den Pfeil daneben kopieren Sie ihn als Datei.'
      }
    ]
  },
  {
    version: '0.16.1',
    entries: [
      {
        kind: 'fix',
        title: 'Transkripte als Gruppenchat',
        text: 'Die Sprechblasen erscheinen auch nach dem Wechsel zwischen Einträgen wieder richtig.'
      }
    ]
  },
  {
    version: '0.16.0',
    entries: [
      {
        kind: 'feature',
        title: 'Fachliteratur ablegen und durchsuchen',
        text: 'Unter «Fachliteratur» legen Sie Fachartikel und Bücher ab, lesen und durchsuchen sie und verknüpfen sie mit Patientendossiers, Sitzungen und PDF-Dokumenten.'
      },
      {
        kind: 'feature',
        title: 'Verbundene KI-Anwendungen lesen verknüpfte Fachliteratur',
        text: 'Eine KI-Anwendung, die ein Patientendossier lesen darf, liest neu auch die Fachliteratur, die mit ihm oder einem seiner Einträge verknüpft ist: unverändert im Originalwortlaut, ohne Pseudonymisierung und ohne Sperrliste. Das gilt auch für Leserechte, die Sie früher erteilt haben. Soll sie ein Werk nicht lesen, verknüpfen Sie es nicht mit diesem Patientendossier oder seinen Einträgen.'
      },
      {
        kind: 'improvement',
        title: 'Transkripte als Gruppenchat',
        text: 'Transkripte mit Sprechern lesen Sie neu wie einen Gruppenchat. Die Angaben zu Einträgen und Patientendossiers stehen rechts in Reitern, und beide Seitenleisten ziehen Sie am Rand auf die gewünschte Breite.'
      }
    ]
  },

  {
    version: '0.15.0',
    entries: [
      {
        kind: 'improvement',
        title: 'Einstellungen im eigenen Fenster',
        text: 'Die Einstellungen öffnen sich neu über der App, mit allen Bereichen links. Angaben zu Datenschutz und Speicherung finden Sie jetzt unter «Daten & Datenschutz».'
      },
      {
        kind: 'feature',
        title: 'Feedback senden',
        text: 'Unter Einstellungen → Feedback schreiben Sie uns eine Nachricht. TheraScript bereitet daraus eine E-Mail vor, die Sie in Ihrem E-Mail-Programm prüfen und selbst senden.'
      },
      {
        kind: 'improvement',
        title: 'Updates direkt installieren',
        text: 'Liegt ein Update bereit, installieren Sie es mit einem Klick unten in der Seitenleiste. TheraScript startet dabei neu.'
      }
    ]
  },
  {
    version: '0.14.0',
    entries: [
      {
        kind: 'feature',
        title: 'Claude mit Patientendossiers verbinden',
        text: 'Verbinden Sie Claude Desktop oder Claude Code unter Einstellungen → KI-Verbindungen. Sie bestimmen für jedes Patientendossier, ob Claude es pseudonymisiert lesen oder auch ändern darf. Diagnosen und Medikation liest es unverändert. Was Claude liest, kann es an seinen Anbieter senden.'
      },
      {
        kind: 'feature',
        title: 'Eigene Notizen',
        text: 'Mit «Neue Notiz» schreiben Sie Notizen und ordnen sie Patientendossiers zu. Mit «Pseudonymisieren» ersetzen Sie erkannte Angaben durch Platzhalter.'
      },
      {
        kind: 'improvement',
        title: 'Alles unter «Einträge»',
        text: 'Aufnahmen, PDF-Dokumente und Notizen stehen neu gemeinsam unter «Einträge». Nach einem PDF-Import springt TheraScript zur neuen Karte.'
      }
    ]
  },
  {
    version: '0.13.0',
    entries: [
      {
        kind: 'feature',
        title: 'Neuerungen auf einen Blick',
        text: 'Nach einem Update zeigt TheraScript, was sich geändert hat. Frühere Versionen finden Sie unter Einstellungen → Neuerungen.'
      },
      {
        kind: 'fix',
        title: 'Keine Passwort-Abfrage mehr nach Updates',
        text: 'Nach einem Update fragt macOS nicht mehr nach Ihrem Passwort für den Schlüsselbund.'
      },
      {
        kind: 'improvement',
        title: 'Keine Titel in kopierten Dateien',
        text: 'Als Datei kopierte Sitzungen und Dossiers enthalten die Titel der Sitzungen nicht mehr.'
      }
    ]
  },
  {
    version: '0.12.2',
    entries: [
      {
        kind: 'feature',
        title: 'Sprecher zuordnen',
        text: 'Ordnen Sie die Sprecher einmal pro Sitzung zu. Dieselbe Person heisst dann im ganzen Patientendossier gleich, zum Beispiel «Klient:in 1».'
      },
      {
        kind: 'improvement',
        title: 'Grösseres Fenster beim Start',
        text: 'TheraScript öffnet so gross, wie es Ihr Bildschirm zulässt.'
      }
    ]
  },
  {
    version: '0.12.1',
    entries: [
      {
        kind: 'feature',
        title: 'Patientendossier als Datei kopieren',
        text: 'Auf der Seite eines Dossiers kopieren Sie das ganze Dossier als Datei. Bitte prüfen Sie den Inhalt, bevor Sie ihn weitergeben.'
      },
      {
        kind: 'improvement',
        title: 'Neue Sprechertrennung',
        text: 'Für die Sprechertrennung gilt ein neues Standardverfahren. Das bisherige bleibt unter Einstellungen → Modelle wählbar.'
      },
      {
        kind: 'improvement',
        title: 'Kopierte Dateien',
        text: 'Dateinamen enthalten keine Sitzungstitel mehr. Beim Löschen einer Sitzung oder eines Dossiers wird auch die zum Kopieren angelegte Datei gelöscht.'
      }
    ]
  },
  {
    version: '0.12.0',
    entries: [
      {
        kind: 'feature',
        title: 'Neue Spracherkennung',
        text: 'Cohere Transcribe 2 schreibt Hochdeutsch und Schweizerdeutsch als hochdeutschen Text, lokal auf Ihrem Mac.'
      },
      {
        kind: 'feature',
        title: 'Sitzung als Datei kopieren',
        text: 'Ein Knopf im Editor kopiert die Sitzung als Datei, in der gerade gewählten Ansicht.'
      }
    ]
  },
  {
    version: '0.11.0',
    entries: [
      {
        kind: 'feature',
        title: 'Patientendossiers und Suche',
        text: 'Ordnen Sie Sitzungen und PDF-Dokumente Patientendossiers zu und durchsuchen Sie alles mit ⌘K.'
      },
      {
        kind: 'feature',
        title: 'Klartext-Ansicht',
        text: 'Im Editor wechseln Sie zwischen «Pseudonymisiert» und «Klartext».'
      },
      {
        kind: 'improvement',
        title: 'Sitzungen bleiben erhalten',
        text: 'Sitzungen werden nicht mehr nach 30 Tagen gelöscht. Sie bleiben, bis Sie sie selbst löschen.'
      }
    ]
  },
  {
    version: '0.10.1',
    entries: [
      {
        kind: 'improvement',
        title: 'Schweizerdeutsch-Modell entfernt',
        text: 'Das zusätzliche Swiss-German-Modell darf aus Lizenzgründen nicht mehr mitgeliefert werden. Schweizerdeutsch wird weiterhin transkribiert.'
      }
    ]
  }
]
