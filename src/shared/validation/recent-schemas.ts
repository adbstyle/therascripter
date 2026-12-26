import { z } from 'zod'

const Id = z.string().min(1).max(64)

/** `recent:touch` — geöffnetes Dossier, geöffnete Sitzung oder Notiz (#213). */
export const RecentTouchSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('dossier'), id: Id }).strict(),
  z.object({ kind: z.literal('session'), id: Id }).strict(),
  z.object({ kind: z.literal('note'), id: Id }).strict()
])
