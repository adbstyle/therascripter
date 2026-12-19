# ADR-011: Cohere Transcribe 2 über crispasr statt whisper.cpp

**Status:** Accepted
**Datum:** 2026-12-19
**Löst ab:** [ADR-002](002-whisper-cpp-asr.md) (whisper.cpp als ASR)
**Ergänzt:** [ADR-007](007-pipeline-inversion.md) (Stitching bleibt, für crispasr mit 16 kHz)
**Kontext-PRs:** #241 (ASR-Naht `AsrEngine`), #242 (16-kHz-Stitch), #243 (crispasr-Laufzeit), #244 (Katalogeintrag), #245 (Nachladen ohne Sperre), PR 6 (Umschalten)

## Kontext

Therapiesitzungen sind Hochdeutsch und Schweizerdeutsch, oft gemischt. Seit v0.8 transkribiert Whisper Large V3 Turbo (Q5_0) über `whisper-cli` (ADR-002). Mit Cohere Transcribe 2 (2B, Apache 2.0) gibt es ein Modell, das auf allen gemessenen Sätzen besser ist und schneller läuft. whisper.cpp kann es nicht ausführen; CrispASR (MIT) kann es.

Gemessen am 2026-12-18 auf einem 64-GB-Mac (M5 Pro), alle Eingaben 16 kHz, gleiche Normalisierung, Wortfehlerrate:

| Datensatz | Whisper Turbo Q5_0 | Whisper Fine-Tune Hochdeutsch | Cohere 2B Q5_K |
|---|---|---|---|
| FLEURS Hochdeutsch, 3.2 h | 5.21 % | 4.52 % | 2.50 % |
| SPC_R Berner Grossrat, 1.8 h | 12.37 % | 14.09 % | 11.22 % |
| ASGDTS Mundart, 5'750 Clips, 12.7 h | 27.12 % | 31.59 % (1'150 Clips) | 24.52 % |
| SRF «Input», gegengelesen | 17.2 % | – | 12.1 % |

| | Whisper Turbo | Cohere 2B |
|---|---|---|
| Spitzenspeicher (`phys_footprint`, 16-kHz-Stitch) | 0.9–1.5 GB | 1.9–2.8 GB |
| Tempo (× Echtzeit) | 18–28 | 58–80 |
| Download | 0.57 GB | 1.52 GB |

Cohere Nano wurde mitgemessen und verworfen: auf Mundart schlechter als Whisper.

## Entscheidung

1. **Modell:** Cohere Transcribe 2, Q5_K-GGUF, unverändert gespiegelt von `cstr/cohere-transcribe-2.0-GGUF@22225ef` (Basis `CohereLabs/cohere-transcribe-2.0@e7a14c4`). Katalog-ID `cohere-transcribe-2`, Datei `asr/cohere-transcribe-2-q5_k-v1.gguf`, 1'517'371'360 Bytes, sha256 `f13ebce2…bb41`. Pflichtmodell und Standard der Gruppe `asr`.
2. **Laufzeit:** `crispasr` (CrispASR v0.8.60), statisch aus gepinntem Tag plus Commit gebaut (`scripts/setup-crispasr.sh`), `minos 14.0`, keine Homebrew-Abhängigkeit. Die App wählt die Laufzeit über das Katalogfeld `runtime` (`resolveAsrEngine`, `CrispAsrEngine`). Aufruf nur mit ausdrücklichem Modellpfad — das Programm enthält Download-Code, `-m auto` und ähnliche Optionen sind tabu.
3. **Eingabe 16 kHz:** crispasr hält die ganze Eingabe in ihrer Abtastrate im Speicher. Der Stitch nach ADR-007 liefert für crispasr 16 kHz (Dezimation ×3, `pcm-decimate.ts`); 48 kHz kostete 1.4–1.5 GB pro Stunde zusätzlich.
4. **`-l de`, `verbatim`:** wie gemessen. Füllwörter entfernt weiterhin `removeFillerWords`.
5. **Kein Aussperren:** Bestandsnutzer mit installiertem Whisper sehen keinen Ersteinrichtungs-Bildschirm. Ein Pflichtmodell einer Gruppe mit Slot zählt dort nur, solange die Gruppe kein installiertes aktives Modell hat. Cohere trägt `backgroundDownload`: der `ModelProvisioner` lädt es im Hintergrund nach (nie neben einem anderen Download, nicht im `WorkGuard`).
6. **Einmalige Umstellung:** Liegt Cohere geprüft da (`isModelVerified`) und läuft nichts, stellt `applyAsrDefaultSwitch` den Slot einmal um, von beiden Whisper-Modellen aus (`ASR_DEFAULT_SWITCH.from`). Das Hochdeutsch-Fine-Tune ist auf allen Sätzen schlechter als Cohere; eine Ausnahme dafür entfällt. Der Zähler `asrDefaultGeneration` verhindert eine zweite Umstellung; der Hinweis `default-changed` nennt den Rückweg. Neuinstallationen starten auf dem aktuellen Stand und sehen keinen Hinweis.
7. **Whisper eine Version lang:** In v0.12.x bleiben beide Whisper-Modelle wählbar und `whisper-cli` gebündelt. Der Rückweg ist ein Klick in Einstellungen → Modelle. Die nächste Version entfernt die Laufzeit, die übernächste die Dateien (`RETIRED_MODELS`).
8. **Speicher beim Erststart:** Mindestens 6 GB frei (bis v0.11.x 5 GB). Download ~3.0 GB, danach ~3.4 GB Modelle.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Whisper behalten | Auf allen Sätzen schlechter, zwei- bis dreimal langsamer |
| Cohere Nano | Auf Mundart schlechter als Whisper |
| Fertiges CrispASR-Paket von GitHub | Fremde Binärdatei, dynamisch gegen Homebrew gelinkt, keine Kontrolle über Build-Schalter |
| Modell selbst umwandeln | Das gespiegelte Artefakt ist genau das gemessene; eine eigene Umwandlung müsste neu gemessen werden |
| Fehlendes Cohere sperrt die App | Bestandsnutzer kämen nach einem DMG-Update offline nicht mehr in die App (gleiche Regel wie das Suchmodell, #210) |
| `clean` statt `verbatim` | Ungemessen; könnte Wiederholungen streichen |

## Folgen

- Bessere Transkripte auf Hochdeutsch und Mundart, rund dreimal schnellerer ASR-Schritt.
- Mehr Speicher: 1.9–2.8 GB Spitze statt 0.9–1.5 GB, und ~0.9 GB mehr Download. Auf Macs mit ≤ 8 GB RAM läuft crispasr mit `CRISPASR_COHERE_V2_BATCH=1` (rund 0.4 GB weniger). **v0.12.0 ist am 2026-12-19 vor einem Lauf auf einem 8-GB-Mac erschienen (Entscheid des Herausgebers); die Messung dort steht noch aus.** Vorlauf auf dem 64-GB-Release-Mac: 45 min und 2 h erreichten «review», crispasr-Spitze 2.4 bzw. 2.8 GB.
- Exit 0 ist kein Erfolg: `CrispAsrEngine` verlangt eine JSON-Datei mit genau einem Eintrag in `transcription[]`; leerer Text ist Stille. Fortschritt und Herzschlag kommen aus den `CRISPASR_COHERE_V2_BENCH`-Zeilen.
- `-mc 0` (ADR-006/007) gilt nur noch für die Whisper-Laufzeit; crispasr hat keinen entsprechenden Schalter. Schutz vor Stille-Halluzinationen bleibt das Stitching (ADR-007).
- macOS-Mindestversion bleibt 26: `crispasr` selbst braucht nur 14.0, die Whisper- und llama-Bundles linken aber gegen das macOS-26-SDK (#97).
- Release: `release.sh` verlangt das Cohere-GGUF (Grösse und sha256 wie im Katalog) und die Whisper-Datei auf dem Release-Mac und ruft den Smoke mit `--require-asr`. Die Release-Prüfung baut den Seed mit Whisper im Slot und prüft die Umstellung samt genau einem Hinweis.
- Rückweg für uns: Patch-Version mit Whisper als Pflicht und Cohere optional, `ASR_DEFAULT_GENERATION` erhöht, `from`/`to` gedreht.

## Referenzen

- `src/shared/model-catalog.ts` (Eintrag `cohere-transcribe-2`), `src/shared/constants/asr-default.ts`
- `src/main/ml/asr/CrispAsrEngine.ts`, `src/main/services/model-provisioners.ts`, `applyAsrDefaultSwitch` in `src/main/services/ModelDownloadService.ts`
- [Transkriptions-Pipeline](../features/transcription-pipeline.md), [Modellverwaltung](../features/model-management.md) («Background download of a new ASR default»)
- `THIRD_PARTY_LICENSES.md` (Cohere Transcribe 2, CrispASR)
