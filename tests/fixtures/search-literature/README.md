# Referenz-Set der Suche in Fachliteratur (Spike #276)

Fester Massstab für die Suche nach Bedeutung in deutscher und englischer Fachliteratur.
Mass, Abschnitte und Auswertung sind dieselben wie beim Referenz-Set der Sitzungssuche
(`tests/fixtures/search-reference/`). Die Urteile entstanden etwas anders, siehe «Vergleich mit der
Sitzungssuche».

## Ergebnis (2026-12-27)

**Knapp nicht tragfähig.** Der deutsche Wert liegt 0.008 unter dem Zielwert der Sitzungssuche
(0.52). Der englische Wert liegt 7 % unter dem deutschen, erlaubt sind 10 %.

| | Deutsche Artikel | Englische Artikel |
|---|---|---|
| nDCG@10 (Bedeutung, vor der Schwelle) | **0.512** | **0.477** |
| 95 %-CI (Bootstrap über die Anfragen) | 0.421–0.598 | 0.396–0.560 |
| Wiederholung, frischer Prozess und frische Datenbank | 0.512 | 0.477 |
| Hit@5 | 0.70 | 0.68 |
| Wörtliche Treffer zuerst, ohne Schwelle | 0.546 | 0.562 |
| Reihenfolge der App (Schwelle 0.71, gruppiert) | 0.334 | 0.327 |

Die Messunsicherheit ist rund ±0.09. Der Abstand zum Zielwert liegt also weit innerhalb davon.
Je Anfrageart (deutsch / englisch): thematisch 0.74 / 0.67 · Frage 0.62 / 0.71 ·
Fachbegriff 0.60 / 0.55 · Umschreibung 0.42 / 0.30 · Fallbezug 0.20 / 0.27.

«Höchstens 10 % darunter» ist als «unter dem gemessenen deutschen Wert» gelesen. Gegen den
Zielwert gelesen (0.468) ist das Kriterium ebenfalls erfüllt.

**Entscheid des Product Owners (2026-12-27):** Die Literatursuche wird trotzdem mit dem heutigen
Suchverfahren gebaut.

**Zielwerte für die Abnahme: nDCG@10 ≥ 0.42 (deutsche Artikel) und ≥ 0.39 (englische Artikel)**,
jeweils die untere Grenze des 95 %-CI, auf zwei Stellen abgerundet. `npm run
test:literature-quality` prüft sie (`LITERATURE_TARGETS` in
`src/main/search/__tests__/literatureSet.ts`).

### Vergleich mit der Sitzungssuche

- **Urteile:** Bei der Sitzungssuche wurden die ersten Treffer der Suche nachträglich noch einmal
  bewertet. Das brachte 106 zusätzliche Urteile und hebt den Wert. Hier fehlt dieser Schritt, dafür
  gab es zwei volle Durchgänge. Ohne die 106 Urteile hat die Sitzungssuche 0.544 (95 %-CI
  0.494–0.592). An dieser unteren Grenze gemessen wäre auch die Literatursuche tragfähig.
- **Schwelle:** In der Reihenfolge der App hat die Sitzungssuche 0.383, die Literatur 0.334 und
  0.327. Bei der Schwelle 0.71 liegt nur bei 54 % der deutschen und 45 % der englischen Anfragen
  mindestens eine passende Stelle über der Schwelle (Sitzungen 60 %). Die Umsetzung muss die
  Schwelle für Literatur eigens prüfen.

Vollständige Werte samt den ersten zehn Abschnitten je Anfrage: `results/quality.json`.

### Woran es liegt

- Umschreibungen und Fallbezüge finden ihre Stelle oft nicht: Bei 12 der 56 deutschen und 13 der
  56 englischen Anfragen steht keine genau passende Stelle in den ersten zehn Abschnitten.
- Literaturverzeichnisse belegen rund 10 % der ersten zehn Plätze. Ohne sie steigt der Wert leicht,
  auf 0.519 (deutsch) und 0.497 (englisch). Weggelassen sind die Abschnitte nach der Überschrift
  «Literatur» oder «References», ausser den 6, die eine bewertete Stelle enthalten.
- Innerhalb einer Sprache liegt der Wert höher (nur deutsche Artikel 0.557, nur englische 0.542).

## Inhalt

| Pfad | Inhalt |
|---|---|
| `articles.json` | 16 Artikel (je 8 deutsch und englisch) mit Autor:innen, DOI, Lizenz und Änderungshinweis |
| `reports/*.txt` | Text der Artikel, eine Zeile `B: …` pro PDF-Seite |
| `queries.jsonl` | 128 deutsche Anfragen, je 64 pro Artikelsprache |
| `qrels.jsonl` | 939 Relevanzurteile (Anfrage, Unit, Note 1 oder 2); fehlendes Paar = Note 0 |
| `RATER.md` | Wortlaut der Bewertungsanleitung |
| `qrels-parts/` | Rohurteile, Zielstellen der Anfragen und Gegenprobe |
| `results/quality.json` | Messwerte |

Anfragen je Sprache: 16 Fachbegriffe im Wortlaut, 16 Umschreibungen, 8 Fragen, 8 thematische,
8 mit Fallbezug, 8 ohne Treffer (`negativ`). `language` ist die Sprache der Artikel, auf die eine
Anfrage zielt.

**Lizenz.** Alle Artikel stehen unter CC BY 4.0. Die Texte in `reports/` stehen deshalb nicht unter
der MIT-Lizenz dieses Repositorys; Nachweise in `articles.json`. Der Text stammt aus den PDF-Dateien der Verlage
(offener Bestand von PubMed Central), gelesen mit derselben Bibliothek wie in der App
(`scripts/literature-extract.ts`). Trennstriche, Kopfzeilen und Literaturverzeichnisse sind
absichtlich geblieben, weil die App sie auch sieht. Abbildungen und Layout fehlen.
Entfernt sind auch Werbung und Hinweise der Verlage, die nicht zum Artikel gehören, am Ende von
`de1`, `de6` und `de7`. Danach wurde neu gemessen; bewertete Stellen waren nicht betroffen.

## Herkunft der Relevanzurteile

Alles unten ausser der Messung selbst war vor der ersten Messung festgelegt und committet.

1. **Zwei unabhängige Durchgänge:** Sprachmodell-Agents (Claude) haben jede Unit jedes Artikels
   gegen jede Anfrage bewertet, ohne Suchergebnisse und ohne die Zielstellen zu kennen. Von 964
   Paaren mit mindestens einer Note sind 654 gleich bewertet, 5 stehen 2 gegen 0
   (gewichtetes Kappa über alle Paare 0.87).
2. **Entscheid:** Die 310 abweichenden Paare hat ein dritter Durchgang blind entschieden.
3. **Prüfung der Urteile:** Der Product Owner hat die Stichprobe von Hand (jede fünfte Anfrage)
   nicht gemacht, sondern die Prüfung delegiert. An ihre Stelle treten:
   - *Bekannte Zielstellen* (`qrels-parts/zielstellen.jsonl`): Jede der 112 Anfragen mit Treffern
     entstand aus einer Textstelle. Die Urteile erkennen alle 112, davon 105 mit Note 2.
   - *Gegenprobe* (`qrels-parts/gegenprobe.jsonl`): 463 Paare, neu und blind bewertet, darunter 259
     mit Note 0, die wegen gleicher Wörter oder Nachbarschaft leicht zu verwechseln sind. 409 (88 %)
     sind gleich, keines steht 2 gegen 0. Die Urteile blieben danach unverändert.

Grenzen: Alle Bewerter sind Claude-Modelle, eine gemeinsame Fehleinschätzung fiele nicht auf. Die
Grenze zwischen Note 1 und 0 ist unscharf (33 der 259 Paare mit Note 0 bekamen in der Gegenprobe
Note 1). f024, f031 und f058 haben keine Stelle mit Note 2.

Empfindlichkeit gegen andere Urteile:

| Urteile | Deutsch | Englisch | Tragfähig |
|---|---|---|---|
| wie gemessen | 0.512 | 0.477 | nein |
| nur erster Durchgang | 0.507 | 0.470 | nein |
| nur zweiter Durchgang | 0.516 | 0.483 | nein |
| mit den Noten der Gegenprobe | 0.513 | 0.473 | nein |
| nur Stellen mit Note 2 | 0.539 | 0.525 | ja |

## Wiederholen

`npm run test:literature-quality`, Umgebungsvariablen im Kopf von
`src/main/search/__tests__/literature-set.model.test.ts`.

Gemessen wurde unter Linux auf dem Prozessor in fp32, nicht auf einem Mac in bf16. Auf demselben
Rechner ergibt die Sitzungssuche 0.569, auf dem Mac 0.568. Vor der ersten Messung hat ein
Testlauf des Messcodes die Messung einmal gestartet; er wurde abgebrochen, ohne Werte auszugeben.

Wer Anfragen oder Urteile ändert, misst und setzt die Zielwerte neu.
