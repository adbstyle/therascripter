import { useCallback, useEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import {
  chipSpots,
  clearChipSpots,
  stepChipSpot,
  type ChipSpotsState
} from '../extensions/chipSpots'
import { isModalDialogOpen } from '../navigation/navigation'
import { revealElement } from '../utils/pageFind'

/**
 * Durch die Stellen eines Pseudonyms blättern. Esc und ein Klick in den Text
 * beenden die Markierung.
 */
export function useChipSpots(
  editor: Editor | null,
  onJump?: () => void
): {
  spots: ChipSpotsState | null
  step: (entityId: string, delta: 1 | -1) => void
} {
  const [, setVersion] = useState(0)
  // Beim Rendern gelesen: das Laden ersetzt den Editorzustand ohne Transaktion
  const spots = editor && !editor.isDestroyed ? chipSpots(editor.state) : null
  const renderedRef = useRef(spots)
  renderedRef.current = spots

  useEffect(() => {
    if (!editor) return
    const onTransaction = (): void => {
      if (chipSpots(editor.state) !== renderedRef.current) setVersion((v) => v + 1)
    }
    editor.on('transaction', onTransaction)
    return () => {
      editor.off('transaction', onTransaction)
    }
  }, [editor])

  const active = spots !== null
  useEffect(() => {
    if (!editor || !active) return
    const clear = (): void => {
      if (!editor.isDestroyed && chipSpots(editor.state)) {
        editor.view.dispatch(clearChipSpots(editor.state))
      }
    }
    // Vor allen anderen Handlern gemerkt: die Suchleiste nimmt Esc für sich
    let findOpen = false
    const beforeKey = (): void => {
      findOpen =
        document.querySelector('[role="search"][aria-label="Auf der Seite suchen"]') !== null
    }
    // Bubble-Phase auf document: vor dem Esc der Seite (window), das zurückginge
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.isComposing || findOpen) return
      // ProseMirror verbraucht jedes Esc im Text, ohne selbst etwas damit zu tun
      const inEditor = event.target instanceof Element && event.target.closest('.ProseMirror')
      if (event.defaultPrevented && !inEditor) return
      if (isModalDialogOpen() || document.querySelector('[role="menu"]')) return
      event.preventDefault()
      clear()
    }
    const onPointerDown = (event: PointerEvent): void => {
      if (!editor.isDestroyed && editor.view.dom.contains(event.target as Node)) clear()
    }
    document.addEventListener('keydown', beforeKey, true)
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      document.removeEventListener('keydown', beforeKey, true)
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [editor, active])

  const step = useCallback(
    (entityId: string, delta: 1 | -1) => {
      if (!editor || editor.isDestroyed) return
      editor.view.dispatch(stepChipSpot(editor.state, entityId, delta))
      const next = chipSpots(editor.state)
      if (!next) return
      const dom = editor.view.nodeDOM(next.positions[next.active])
      if (dom instanceof Element) {
        revealElement(dom, dom.closest('[data-page-root]') ?? document.body)
      }
      onJump?.()
    },
    [editor, onJump]
  )

  return { spots, step }
}
