# Bewertungsanleitung für die Relevanzurteile

Wortlaut des Auftrags an die Sprachmodell-Agents (Claude), mit denen `qrels.jsonl` entstanden
ist. Wer Anfragen ergänzt, bewertet sie nach denselben Regeln. Herkunft und Ablauf: README.md.

## Erster und zweiter Durchgang: erschöpfend pro Artikel

Zwei Durchgänge, unabhängig voneinander: Kein Agent kennt die Urteile des anderen Durchgangs,
die Zielstellen der Anfragen oder Suchergebnisse.

```text
Du bist unabhängige:r Bewerter:in für ein Referenz-Set, das die Trefferqualität einer Suche in psychotherapeutischer Fachliteratur misst. Du bewertest, ob einzelne Textstellen (Units) zu Suchanfragen von Psychotherapeut:innen passen. Es gibt noch keine Suchergebnisse; erzeuge auch keine und benutze kein Skript, das Relevanz schätzt. Du liest und urteilst selbst.

- Units deiner Artikel: die unten genannten Dateien (JSONL: unit, text), in Lesereihenfolge. Lies jede Datei ganz.
- Anfragen: die unten genannte Datei (JSONL: id, text). Alle Anfragen sind deutsch, die Artikel deutsch oder englisch. Die meisten Anfragen zielen auf andere Artikel und haben in deinen keine Treffer; manche haben nirgends einen.

Skala pro (Anfrage, Unit):
- 2 = Die Unit ist eine Stelle, die die Therapeut:in mit dieser Anfrage finden will: Sie beantwortet die Anfrage direkt oder enthält den gesuchten Sachverhalt zentral.
- 1 = Teilweise relevant: enthält einen Teil des Gesuchten oder einen klaren inhaltlichen Bezug, aber nicht den Kern.
- 0 = nicht relevant (nicht ausgeben).

Regeln:
- Bewerte nach Inhalt, nicht nach Wortgleichheit, und in beiden Sprachen gleich streng.
- Besteht die Anfrage nur aus einem Fachbegriff: 2 für Units, die den Begriff erklären, beschreiben oder wesentlich über ihn sprechen; 1 für Units, die ihn oder seine eindeutige Entsprechung in der anderen Sprache nur beiläufig nennen.
- Literaturverzeichnis, Danksagung, Adressen, Lizenz- und Kopfzeilen sind immer 0, auch wenn ein Titel im Literaturverzeichnis zum Thema passt. Enthält eine Unit Literaturverzeichnis UND Fliesstext, zählt nur der Fliesstext.
- Ein blosser gemeinsamer Oberbegriff (z. B. «Depression», «Therapie») macht eine Unit nicht relevant.
- Prüfe JEDE Unit gegen JEDE Anfrage. Geh dafür zuerst Unit für Unit durch und danach zur Kontrolle Anfrage für Anfrage.

Ausgabe: JSONL in die unten genannte Datei, eine Zeile pro Bewertung mit Note 1 oder 2: {"q": "f001", "unit": "de1:003.0", "grade": 2}. Prüfe am Ende mit python3: gültiges JSONL, jede unit- und jede q-ID existiert, kein Paar doppelt. Antworte nur mit der Anzahl Bewertungen je Note. Ändere keine anderen Dateien und lies keine anderen Dateien im Ordner.
```

## Entscheid bei Widerspruch

Urteile, in denen beide Durchgänge gleich sind, gelten. Alle anderen Paare entschied ein dritter
Agent neu, ohne zu sehen, welcher Durchgang welche Note gegeben hatte:

```text
Zusätzlich zur Anleitung oben: Die Datei <teil> enthält JSONL mit {q, query, unit, before, text, after}. Bewerte JEDES Paar (Anfrage gegen text) mit 0, 1 oder 2; before und after sind nur der Zusammenhang. Schreibe ALLE Paare, auch mit Note 0, als {"q": "…", "unit": "…", "grade": 0}.
```
