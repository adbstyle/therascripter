# ADR-002: whisper.cpp für Spracherkennung

**Status:** Superseded by [ADR-011](./011-cohere-transcribe-crispasr.md)
**Datum:** 2025-02
**Superseded:** 2026-12 — Cohere Transcribe 2 über crispasr ist Standard und Pflichtmodell. Whisper Large V3 Turbo und das Hochdeutsch-Fine-Tune bleiben in v0.12.x als Rückweg wählbar (`whisper-cli` bleibt gebündelt) und fallen in der nächsten Version weg.

> **2026-12 — Hinweis:** Diese Entscheidung wurde durch ADR-011 abgelöst. Bestandsnutzer
> werden einmalig von Whisper auf Cohere umgestellt; Neuinstallationen laden Whisper nicht mehr.

## Kontext

Therascript benötigt ein ASR-Modell (Automatic Speech Recognition) für die Transkription von Therapiesitzungen auf Deutsch und Schweizerdeutsch. Das Modell muss lokal auf Apple Silicon laufen, Word-Timestamps für Speaker-Alignment liefern und innerhalb des 8 GB RAM-Budgets bleiben. Die Verarbeitungszeit soll maximal 2x Echtzeit betragen (NFR-3).

## Entscheidung

whisper.cpp (C++) mit dem Modell Whisper Large V3 Turbo in Q5_0-Quantisierung wird als Subprocess aufgerufen. Metal GPU-Beschleunigung auf Apple Silicon ist aktiviert.

| Eigenschaft | Wert |
|-------------|------|
| Modell | whisper-large-v3-turbo (809M Parameter) |
| Runtime | whisper.cpp (C++, Metal GPU) |
| Quantisierung | Q5_0 (~0.57 GB Disk; Spitzenspeicher gemessen 2026-12: 0.9–1.5 GB `phys_footprint`, die ursprünglich angenommenen ~1.8 GB RAM / ~1.6 GB Disk waren zu hoch) |
| Deutsch WER | ~4-5% (Hochdeutsch) |
| Geschwindigkeit (M1) | ~0.3-0.5x Echtzeit (60 Min Audio in 18-30 Min) |
| Geschwindigkeit (M3 Pro) | ~0.15-0.3x Echtzeit |
| Word-Timestamps | Ja (`--word-timestamps`) |

## Begründung

- **Keine Python-Dependency:** whisper.cpp ist ein nativer C++-Binary — kein Python-Overhead für ASR, kleineres Bundle.
- **Metal GPU:** Schnellste Variante auf Apple Silicon dank nativer Metal-Beschleunigung.
- **Q5_0-Quantisierung:** Minimaler Qualitätsverlust bei deutlich geringerem RAM-Verbrauch (damals angenommen ~1.8 GB statt ~6 GB für das volle Modell; gemessen 0.9–1.5 GB, siehe oben).
- **Subprocess-Architektur:** Einfacher und robuster als ein N-API Addon (Entscheidung T2). Prozess kann sauber beendet werden, Crashes isoliert.
- **Schweizerdeutsch:** `language=de` mit `task=transcribe` führt implizite Dialektnormalisierung durch — für leichten bis mittleren Dialekt ausreichend.
- **Alternative verworfen — faster-whisper (Python):** Gute Performance via CTranslate2, aber erfordert Python-Runtime für ASR und bietet keine Metal-Beschleunigung auf macOS.
- **Alternative verworfen — mlx-whisper (Python):** Schnellste Implementation auf Apple Silicon (~0.15-0.3x RTF), aber erfordert Python-Sidecar auch für ASR. Als Plugin-Alternative vorgesehen (NFR-9).

## Konsequenzen

- **Separate Binary:** whisper.cpp muss als vorcompilierter Binary mitgeliefert werden (~5 MB).
- **Modell-Download:** ~0.57 GB beim Erststart. *Nachtrag 2026-12:* Seit ADR-011 gehört Whisper nicht mehr zum Erststart-Download; Bestandsnutzer behalten die Datei eine Version lang.
- **Schweizerdeutsch-Limitation:** Starker Dialekt (Wallis, Graubünden) liefert schlechtere Ergebnisse. Post-MVP: Fine-Tuning auf STT4SG-Daten geplant. *Nachtrag:* Ein externes Swiss-German-Fine-Tune (Flurin17) war von v0.8.x bis v0.10.0 im Katalog und wurde wegen seiner nicht-kommerziellen Lizenz (CC BY-NC 4.0) entfernt (#185). Ein Ersatz braucht eine Lizenz, die den Einsatz in Praxen erlaubt.
- **Plugin-Architektur:** NFR-9/10 erfordern, dass das ASR-Modell austauschbar bleibt — z.B. gegen mlx-whisper oder ein fine-getuntes Modell. *Nachtrag 2026-12:* Die Naht kam mit #241 (`AsrEngine`, Katalogfeld `runtime`, `resolveAsrEngine`) und machte den Wechsel auf crispasr/Cohere möglich (ADR-011).
