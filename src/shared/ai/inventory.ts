/**
 * Buchführung der KI-Verbindung (#267, ADR-012): welche Angaben eine verbundene
 * KI-Anwendung lesen und ändern kann. Einzige Quelle für die Übersicht in
 * Einstellungen → KI-Verbindungen und für docs/product/features/ai-data.md.
 * aiInventory.test.ts vergleicht sie mit dem Datenbankschema, mit den Antworten
 * der Werkzeuge und mit tools.json.
 */

export interface AiDataItem {
  data: string
  /** null: nie. Sonst, in welcher Form. */
  read: string | null
  /** null: nie. Sonst, was sie tun kann. */
  write: string | null
  /** `tabelle.spalte`, aus der die Angabe stammt. */
  columns: readonly string[]
  /** `werkzeug.angabe`, mit der die KI-Anwendung die Angabe ändert. */
  inputs?: readonly string[]
  /** Ändert sich nur als Folge einer anderen Änderung, ohne eigene Angabe. */
  indirect?: true
}

export interface AiDataArea {
  area: string
  /** Gilt für alle Zeilen des Bereichs. */
  condition?: string
  items: readonly AiDataItem[]
}

export const AI_DATA: readonly AiDataArea[] = [
  {
    area: 'Patientendossier',
    items: [
      { data: 'Dossier-ID', read: 'Ja', write: null, columns: ['dossiers.public_id'] },
      {
        data: 'Diagnosen und Medikation',
        read: 'Ja, unverändert',
        write: null,
        columns: ['dossiers.diagnoses', 'dossiers.medication']
      },
      {
        data: 'Name, Geburtsdatum und Notiz aus den Stammdaten',
        read: null,
        write: null,
        columns: [
          'dossiers.first_name',
          'dossiers.last_name',
          'dossiers.first_name_norm',
          'dossiers.last_name_norm',
          'dossiers.external_id',
          'dossiers.external_id_norm',
          'dossiers.birth_date',
          'dossiers.note'
        ]
      }
    ]
  },
  {
    area: 'Einträge (Sitzungen und Dokumente)',
    condition:
      'Um Titel, Zusammenfassung oder Text zu ändern, genügt das Schreibrecht für eines der Patientendossiers eines Eintrags; die Änderung gilt dann in allen.',
    items: [
      { data: 'Eintrags-ID', read: 'Ja', write: null, columns: ['sessions.id'] },
      {
        data: 'Datum und Art',
        read: 'Ja',
        write: null,
        columns: ['sessions.type', 'sessions.created_at', 'sessions.document_date']
      },
      {
        data: 'Zusammenfassung',
        read: 'Ja, pseudonymisiert',
        write: 'Ersetzen',
        columns: ['sessions.summary'],
        inputs: ['eintrag_aendern.zusammenfassung']
      },
      {
        data: 'Transkript und Text der Dokumente',
        read: 'Ja, pseudonymisiert',
        write: 'Einzelne Stellen korrigieren',
        columns: ['sessions.anonymized_path'],
        inputs: ['eintrag_aendern.korrekturen']
      },
      {
        data: 'Titel',
        read: null,
        write: 'Neu setzen',
        columns: ['sessions.title', 'sessions.title_plain'],
        inputs: ['eintrag_aendern.titel']
      },
      {
        data: 'Zuordnung zu Patientendossiers',
        read: 'Ja, soweit freigegeben',
        write:
          'Zuordnen: Schreibrecht auf das neue und auf ein bisheriges Patientendossier. Lösen: Schreibrecht auf das gelöste und auf ein weiteres des Eintrags',
        columns: ['session_dossiers.dossier_id'],
        inputs: [
          'eintrag_zuordnen.dossier_id',
          'zuordnung_loesen.dossier_id',
          'eintrag_zuordnen.eintrag_id',
          'zuordnung_loesen.eintrag_id'
        ]
      },
      {
        data: 'Rollen der Sprecher',
        read: 'Ja, selbst benannte pseudonymisiert',
        write:
          'Nur beim Lösen einer Zuordnung: Die Sprecher dieses Patientendossiers gehen verloren',
        indirect: true,
        columns: [
          'dossier_people.role',
          'dossier_people.number',
          'session_speakers.person_id',
          'session_therapists.speaker_key'
        ]
      },
      {
        data: 'Tonaufnahme, Original-PDF, Text vor der Pseudonymisierung und die ersetzten Angaben',
        read: null,
        write: null,
        columns: [
          'sessions.audio_path',
          'sessions.pdf_path',
          'sessions.transcript_path',
          'sessions.diarization_path',
          'sessions.aligned_transcript_path',
          'sessions.extracted_path',
          'sessions.entity_map',
          'sessions.title_entity_snapshot',
          'sessions.summary_entity_snapshot',
          'sessions.summary_plain'
        ]
      }
    ]
  },
  {
    area: 'Notizen',
    condition:
      'Lesbar nur mit Leserecht auf alle Patientendossiers der Notiz, änderbar nur mit Schreibrecht auf alle; ohne Patientendossier nie. Eine selbst geschriebene oder geänderte Notiz ist erst nach der Pseudonymisierung lesbar. Was die KI-Anwendung schreibt, pseudonymisiert Therascript nicht.',
    items: [
      {
        data: 'Text',
        read: 'Ja, pseudonymisiert',
        write: 'Anlegen und ersetzen',
        columns: ['notes.text', 'notes.pseudo_text', 'notes.doc'],
        inputs: ['notiz_ablegen.text', 'notiz_aendern.text']
      },
      {
        data: 'Notiz-ID, Stand und Datum',
        read: 'Ja',
        write: null,
        columns: ['notes.id', 'notes.rev', 'notes.created_at']
      },
      {
        data: 'Zuordnung zu Patientendossiers',
        read: 'Ja',
        write: 'Beim Anlegen',
        columns: ['note_dossiers.dossier_id'],
        inputs: ['notiz_ablegen.dossier_ids']
      },
      {
        data: 'Verknüpfte Einträge',
        read: null,
        write: 'Beim Anlegen',
        columns: ['note_sources.session_id'],
        inputs: ['notiz_ablegen.eintrag_ids']
      },
      {
        data: 'Eigener Titel und die ersetzten Angaben',
        read: null,
        write: null,
        columns: ['notes.title', 'notes.title_entity_snapshot', 'notes.entity_map']
      }
    ]
  },
  {
    area: 'Fachliteratur',
    condition:
      'Nur Werke, die mit einem freigegebenen Patientendossier oder einem seiner Einträge verknüpft sind; das Leserecht genügt, auch ein früher erteiltes.',
    items: [
      {
        data: 'Titel, Autor und Jahr',
        read: 'Ja, unverändert',
        write: null,
        columns: ['literature_works.title', 'literature_works.author', 'literature_works.year']
      },
      {
        data: 'Text',
        read: 'Ja, unverändert, ohne Pseudonymisierung und Sperrliste',
        write: null,
        columns: ['literature_parts.text']
      },
      {
        data: 'Inhaltsverzeichnis',
        read: 'Ja, unverändert',
        write: null,
        columns: ['literature_toc.title', 'literature_toc.level', 'literature_toc.ord']
      },
      {
        data: 'Werk-ID, Umfang, Stand und Zustand',
        read: 'Ja',
        write: null,
        columns: [
          'literature_works.id',
          'literature_works.text_gen',
          'literature_works.word_count',
          'literature_works.part_count',
          'literature_works.textless_count',
          'literature_works.failed_count',
          'literature_works.build_gen',
          'literature_works.build_error',
          'literature_works.toc_attempts_left'
        ]
      },
      {
        data: 'Verknüpfung mit Patientendossier und Einträgen',
        read: 'Ja, soweit freigegeben',
        write: null,
        columns: ['literature_dossiers.dossier_id', 'literature_sessions.session_id']
      },
      {
        data: 'Originaldatei, Dateiname und Dateiformat',
        read: null,
        write: null,
        columns: ['literature_works.file_name', 'literature_works.format']
      }
    ]
  }
]

/** Angaben der Werkzeuge, die nur wählen, was gelesen oder geändert wird. */
export const AI_SELECTOR_INPUTS: readonly string[] = [
  'stammdaten_lesen.dossier_id',
  'eintraege_auflisten.dossier_id',
  'eintraege_auflisten.seite',
  'eintrag_lesen.eintrag_id',
  'eintrag_lesen.seite',
  'eintraege_durchsuchen.suchtext',
  'eintraege_durchsuchen.dossier_id',
  'eintraege_durchsuchen.fortsetzung',
  'eintrag_aendern.eintrag_id',
  'notizen_lesen.dossier_id',
  'notizen_lesen.seite',
  'notiz_aendern.notiz_id',
  'notiz_aendern.stand',
  'literatur_auflisten.dossier_id',
  'literatur_auflisten.seite',
  'literatur_inhaltsverzeichnis.werk_id',
  'literatur_inhaltsverzeichnis.seite',
  'literatur_inhaltsverzeichnis.stand',
  'literatur_lesen.werk_id',
  'literatur_lesen.kapitel',
  'literatur_lesen.stelle',
  'literatur_lesen.richtung',
  'literatur_lesen.ganzes_werk',
  'literatur_lesen.teil',
  'literatur_lesen.stand',
  'literatur_durchsuchen.suchtext',
  'literatur_durchsuchen.dossier_id',
  'literatur_durchsuchen.werk_id'
]

/**
 * Spalten der Tabellen oben, die keine Angabe über Personen sind, die an die
 * KI-Anwendung gehen könnte (Verwaltung der App).
 */
export const AI_INTERNAL_COLUMNS: readonly string[] = [
  'dossiers.id',
  'dossiers.created_at',
  'dossiers.updated_at',
  'dossiers.role_salt',
  'sessions.status',
  'sessions.error_message',
  'sessions.updated_at',
  'sessions.review_at',
  'sessions.word_count',
  'sessions.summary_model_id',
  'sessions.summarized_at',
  'sessions.planned_steps',
  'sessions.retry_count',
  'sessions.pdf_has_scanned_pages',
  'sessions.processed_with_models',
  'sessions.anonymization_count',
  'sessions.deleting_at',
  'sessions.search_rev',
  'session_dossiers.session_id',
  'session_dossiers.assigned_at',
  'session_therapists.session_id',
  'session_therapists.source',
  'dossier_people.id',
  'dossier_people.dossier_id',
  'dossier_people.is_owner',
  'dossier_people.created_at',
  'session_speakers.session_id',
  'session_speakers.dossier_id',
  'session_speakers.speaker_key',
  'session_speakers.source',
  'notes.updated_at',
  'notes.indexed_rev',
  'notes.vec_attempts',
  'notes.vec_next_attempt_at',
  'notes.unchecked',
  'notes.processed_at',
  'notes.processed_with_models',
  'note_dossiers.note_id',
  'note_dossiers.assigned_at',
  'note_sources.note_id',
  'note_sources.origin',
  'literature_works.created_at',
  'literature_works.updated_at',
  'literature_works.build_mode',
  'literature_works.build_queued_at',
  'literature_works.build_attempts',
  'literature_works.deleting_at',
  'literature_parts.id',
  'literature_parts.work_id',
  'literature_parts.gen',
  'literature_parts.ord',
  'literature_parts.method',
  'literature_parts.state',
  'literature_parts.attempts',
  'literature_toc.work_id',
  'literature_toc.gen',
  'literature_toc.part',
  'literature_toc.para',
  'literature_dossiers.work_id',
  'literature_dossiers.linked_at',
  'literature_sessions.work_id',
  'literature_sessions.linked_at'
]

/** Tabellen, aus denen keine Angabe an eine KI-Anwendung geht. */
export const AI_UNSHARED_TABLES: readonly string[] = [
  'ai_accesses',
  'ai_connection_dossiers',
  'ai_connections',
  'app_maintenance',
  'blocklist',
  'dossier_role_counters',
  'issued_dossier_ids',
  'literature_index',
  'literature_index_text',
  'literature_vectors',
  'model_registry',
  'note_chunks',
  'note_former_dossiers',
  'person_role_numbers',
  'recent_items',
  'search_chunks',
  'search_fts',
  'search_fts_config',
  'search_fts_content',
  'search_fts_data',
  'search_fts_docsize',
  'search_fts_idx',
  'search_index_state',
  'search_recent_queries',
  'sqlite_sequence',
  'task_queue'
]

export const AI_DATA_TEXTS = {
  heading: 'Was die KI-Anwendung lesen und ändern kann',
  intro:
    'Gilt nur für freigegebene Patientendossiers. Ändern kann sie nur mit dem Recht «lesen und schreiben». Die Pseudonymisierung kann Angaben übersehen. Mit dem Recht zum Schreiben kann sie zudem verdeckte Angaben erraten, etwa einen Namen, indem sie ihn schreibt und wieder liest. Fachliteratur ist nicht pseudonymisiert.',
  columns: { data: 'Angabe', read: 'Lesen', write: 'Ändern' },
  never: 'Nein',
  other:
    'Nie erhält sie ausserdem die Sperrliste als Liste, den Suchverlauf, das Zugriffsprotokoll und andere Verbindungen.',
  log: 'Therascript führt für jede Verbindung ein Zugriffsprotokoll: Zeit, Aktion und betroffene Einträge, Patientendossiers, Notizen und Werke, nie Texte.'
}

export function renderAiDataMarkdown(): string {
  const { columns, never } = AI_DATA_TEXTS
  const tables = AI_DATA.map(({ area, condition, items }) =>
    [
      `## ${area}`,
      '',
      ...(condition ? [condition, ''] : []),
      `| ${columns.data} | ${columns.read} | ${columns.write} | Quelle in der Datenbank |`,
      '| --- | --- | --- | --- |',
      ...items.map(
        (item) =>
          `| ${item.data} | ${item.read ?? never} | ${item.write ?? never} | ${item.columns.map((c) => `\`${c}\``).join(', ')} |`
      )
    ].join('\n')
  )
  return [
    `# ${AI_DATA_TEXTS.heading}`,
    '<!-- Erzeugt aus src/shared/ai/inventory.ts. Nicht von Hand ändern: `npx vitest run src/main/ai/__tests__/aiInventory.test.ts -u` -->',
    AI_DATA_TEXTS.intro,
    ...tables,
    `${AI_DATA_TEXTS.other}\n\n${AI_DATA_TEXTS.log}`
  ]
    .join('\n\n')
    .concat('\n')
}
