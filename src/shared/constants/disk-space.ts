/**
 * Mindestens freier Speicherplatz für die Ersteinrichtung (Download plus
 * Entpacken): 6 GB dezimal (6 × 10^9 Bytes) — dieselbe Zahl wie README,
 * Website, Installationsanleitung und die Anzeige der App (formatBytes:
 * «6.0 GB»). Die Spitze beim Entpacken liegt bei ~3.8 GB, die Summe von
 * allem gepackt und entpackt bei ~4.8 GB (model-management.md). Bis v0.11.x
 * 5 GB; Cohere Transcribe 2 (ADR-011) macht den Download ~0.9 GB grösser.
 *
 * Eine andere Regel ist `MIN_FREE_AFTER_DOWNLOAD` im AppUpdateService (was
 * nach einem automatischen Update-Download frei bleiben muss).
 */
export const MINIMUM_DISK_SPACE_BYTES = 6_000_000_000
