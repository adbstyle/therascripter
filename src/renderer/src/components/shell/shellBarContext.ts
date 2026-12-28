import { createContext, type ReactNode } from 'react'

/**
 * Seitenleiste eingeklappt und die Hinweise der Shell — was die Seiten von ihr
 * brauchen; ohne `AppShell` leer. Zwei Kontexte, damit ein neuer Hinweis nur die
 * `PageBar` neu rendert, nicht die ganze Seite (`useSidePanel` liest den ersten).
 */
export const SidebarCollapsedContext = createContext(false)
export const ShellNoticesContext = createContext<ReactNode>(null)
