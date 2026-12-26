import { z } from 'zod'

export const ReviewLoadSchema = z.object({
  sessionId: z.string().min(1)
})

export const EntityMapSchema = z.record(
  z.string(),
  z.object({
    original: z.string(),
    placeholder: z.string(),
    type: z.enum(['PERSON', 'ORT', 'DATUM', 'KONTAKT', 'ORGANISATION', 'MEDIZINISCH', 'SONSTIGES']),
    source: z.enum(['ner', 'blocklist', 'manual'])
  })
)

export const ReviewSaveSchema = z.object({
  sessionId: z.string().min(1),
  document: z.object({
    type: z.literal('doc'),
    content: z.array(z.any())
  }),
  entityMap: EntityMapSchema
})

export const ReviewExportClipboardSchema = z.object({
  text: z.string()
})

/**
 * Issue #246 — Markdown-Datei einer Sitzung in die Zwischenablage. Der Name ist
 * ein reiner Dateiname (kein Pfad, nicht versteckt, Endung .md), damit die
 * Datei nur im Export-Ordner entstehen kann.
 */
const markdownFile = {
  fileName: z
    .string()
    .min(4)
    .regex(/^[^/\\:.][^/\\:]*\.md$/, 'Ungültiger Dateiname')
    // APFS begrenzt Namen auf 255 UTF-8-Bytes, nicht Zeichen
    .refine((name) => new TextEncoder().encode(name).length <= 255, 'Dateiname zu lang'),
  markdown: z.string().max(20_000_000)
}

export const ReviewExportMarkdownFileSchema = z.object({
  sessionId: z.string().min(1),
  ...markdownFile
})

/** Markdown-Datei einer Notiz in die Zwischenablage. */
export const NoteExportMarkdownFileSchema = z.object({
  noteId: z.string().min(1),
  ...markdownFile
})

export type ReviewLoadInput = z.infer<typeof ReviewLoadSchema>
export type ReviewSaveInput = z.infer<typeof ReviewSaveSchema>
export type ReviewExportClipboardInput = z.infer<typeof ReviewExportClipboardSchema>
export type ReviewExportMarkdownFileInput = z.infer<typeof ReviewExportMarkdownFileSchema>
