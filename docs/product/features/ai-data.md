# Was die KI-Anwendung lesen und ändern kann

<!-- Erzeugt aus src/shared/ai/inventory.ts. Nicht von Hand ändern: `npx vitest run src/main/ai/__tests__/aiInventory.test.ts -u` -->

Gilt nur für freigegebene Patientendossiers. Ändern kann sie nur mit dem Recht «lesen und schreiben». Die Pseudonymisierung kann Angaben übersehen. Mit dem Recht zum Schreiben kann sie zudem verdeckte Angaben erraten, etwa einen Namen, indem sie ihn schreibt und wieder liest. Fachliteratur ist nicht pseudonymisiert.

## Patientendossier

| Angabe | Lesen | Ändern | Quelle in der Datenbank |
| --- | --- | --- | --- |
| Dossier-ID | Ja | Nein | `dossiers.public_id` |
| Diagnosen und Medikation | Ja, unverändert | Nein | `dossiers.diagnoses`, `dossiers.medication` |
| Name, Geburtsdatum und Notiz aus den Stammdaten | Nein | Nein | `dossiers.first_name`, `dossiers.last_name`, `dossiers.first_name_norm`, `dossiers.last_name_norm`, `dossiers.external_id`, `dossiers.external_id_norm`, `dossiers.birth_date`, `dossiers.note` |

## Einträge (Sitzungen und Dokumente)

Um Titel, Zusammenfassung oder Text zu ändern, genügt das Schreibrecht für eines der Patientendossiers eines Eintrags; die Änderung gilt dann in allen.

| Angabe | Lesen | Ändern | Quelle in der Datenbank |
| --- | --- | --- | --- |
| Eintrags-ID | Ja | Nein | `sessions.id` |
| Datum und Art | Ja | Nein | `sessions.type`, `sessions.created_at`, `sessions.document_date` |
| Zusammenfassung | Ja, pseudonymisiert | Ersetzen | `sessions.summary` |
| Transkript und Text der Dokumente | Ja, pseudonymisiert | Einzelne Stellen korrigieren | `sessions.anonymized_path` |
| Titel | Nein | Neu setzen | `sessions.title`, `sessions.title_plain` |
| Zuordnung zu Patientendossiers | Ja, soweit freigegeben | Zuordnen: Schreibrecht auf das neue und auf ein bisheriges Patientendossier. Lösen: Schreibrecht auf das gelöste und auf ein weiteres des Eintrags | `session_dossiers.dossier_id` |
| Rollen der Sprecher | Ja, selbst benannte pseudonymisiert | Nur beim Lösen einer Zuordnung: Die Sprecher dieses Patientendossiers gehen verloren | `dossier_people.role`, `dossier_people.number`, `session_speakers.person_id`, `session_therapists.speaker_key` |
| Tonaufnahme, Original-PDF, Text vor der Pseudonymisierung und die ersetzten Angaben | Nein | Nein | `sessions.audio_path`, `sessions.pdf_path`, `sessions.transcript_path`, `sessions.diarization_path`, `sessions.aligned_transcript_path`, `sessions.extracted_path`, `sessions.entity_map`, `sessions.title_entity_snapshot`, `sessions.summary_entity_snapshot`, `sessions.summary_plain` |

## Notizen

Lesbar nur mit Leserecht auf alle Patientendossiers der Notiz, änderbar nur mit Schreibrecht auf alle; ohne Patientendossier nie. Eine selbst geschriebene oder geänderte Notiz ist erst nach der Pseudonymisierung lesbar. Was die KI-Anwendung schreibt, pseudonymisiert Therascript nicht.

| Angabe | Lesen | Ändern | Quelle in der Datenbank |
| --- | --- | --- | --- |
| Text | Ja, pseudonymisiert | Anlegen und ersetzen | `notes.text`, `notes.pseudo_text`, `notes.doc` |
| Notiz-ID, Stand und Datum | Ja | Nein | `notes.id`, `notes.rev`, `notes.created_at` |
| Zuordnung zu Patientendossiers | Ja | Beim Anlegen | `note_dossiers.dossier_id` |
| Verknüpfte Einträge | Nein | Beim Anlegen | `note_sources.session_id` |
| Eigener Titel und die ersetzten Angaben | Nein | Nein | `notes.title`, `notes.title_entity_snapshot`, `notes.entity_map` |

## Fachliteratur

Nur Werke, die mit einem freigegebenen Patientendossier oder einem seiner Einträge verknüpft sind; das Leserecht genügt, auch ein früher erteiltes.

| Angabe | Lesen | Ändern | Quelle in der Datenbank |
| --- | --- | --- | --- |
| Titel, Autor und Jahr | Ja, unverändert | Nein | `literature_works.title`, `literature_works.author`, `literature_works.year` |
| Text | Ja, unverändert, ohne Pseudonymisierung und Sperrliste | Nein | `literature_parts.text` |
| Inhaltsverzeichnis | Ja, unverändert | Nein | `literature_toc.title`, `literature_toc.level`, `literature_toc.ord` |
| Werk-ID, Umfang, Stand und Zustand | Ja | Nein | `literature_works.id`, `literature_works.text_gen`, `literature_works.word_count`, `literature_works.part_count`, `literature_works.textless_count`, `literature_works.failed_count`, `literature_works.build_gen`, `literature_works.build_error`, `literature_works.toc_attempts_left` |
| Verknüpfung mit Patientendossier und Einträgen | Ja, soweit freigegeben | Nein | `literature_dossiers.dossier_id`, `literature_sessions.session_id` |
| Originaldatei, Dateiname und Dateiformat | Nein | Nein | `literature_works.file_name`, `literature_works.format` |

Nie erhält sie ausserdem die Sperrliste als Liste, den Suchverlauf, das Zugriffsprotokoll und andere Verbindungen.

Therascript führt für jede Verbindung ein Zugriffsprotokoll: Zeit, Aktion und betroffene Einträge, Patientendossiers, Notizen und Werke, nie Texte.
