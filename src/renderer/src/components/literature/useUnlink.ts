import { useState } from 'react'
import { useToast } from '../../hooks/useToast'
import type { LiteratureLinkTarget } from '../../../../shared/types/Literature'

/** Löst eine Verknüpfung und sagt es an; `name` ist die Gegenseite der Zeile. */
export function useUnlink(): {
  announcement: string
  unlink: (
    workId: string,
    target: LiteratureLinkTarget,
    name: string,
    done?: string
  ) => Promise<boolean>
} {
  const toast = useToast()
  const [announcement, setAnnouncement] = useState('')

  async function unlink(
    workId: string,
    target: LiteratureLinkTarget,
    name: string,
    done = `Verknüpfung mit «${name}» gelöst.`
  ): Promise<boolean> {
    let ok = false
    try {
      ok = (await window.api.literature.unlink(workId, target)).ok
    } catch {
      ok = false
    }
    if (ok) setAnnouncement(done)
    else toast.error(`Die Verknüpfung mit «${name}» konnte nicht gelöst werden.`)
    return ok
  }

  return { announcement, unlink }
}
