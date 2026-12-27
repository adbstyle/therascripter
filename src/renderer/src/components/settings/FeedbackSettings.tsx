import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { Mail } from 'lucide-react'
import {
  FEEDBACK_EMAIL,
  FEEDBACK_KINDS,
  FEEDBACK_MAX_LENGTH
} from '../../../../shared/constants/feedback'
import type { FeedbackComposeResult } from '../../../../shared/types/Feedback'
import { technicalInfoLine } from '../../../../shared/utils/feedbackMail'
import { feedbackDraft, updateFeedbackDraft } from '../../stores/feedbackDraft'
import { Notice, Segmented } from './SettingsUi'
import { settingsButtonPrimary } from './settingsStyles'

/** Adresse nur dort, wo sie gebraucht wird: nach dem Versuch, markierbar. */
const address = <span className="select-text">{FEEDBACK_EMAIL}</span>

/**
 * Einstellungen → Feedback: die App bereitet eine E-Mail vor und übergibt sie
 * dem E-Mail-Programm. Sie verschickt selbst nichts.
 */
export default function FeedbackSettings(): React.JSX.Element {
  const draft = useSyncExternalStore(feedbackDraft.subscribe, feedbackDraft.get)
  const [technical, setTechnical] = useState<string | null>(null)
  const [result, setResult] = useState<FeedbackComposeResult['status'] | null>(null)
  const [sending, setSending] = useState(false)
  const technicalId = useId()
  const handedOverRef = useRef<HTMLDivElement>(null)
  const { placeholder } = FEEDBACK_KINDS.find((kind) => kind.id === draft.kind)!

  useEffect(() => {
    window.api.system
      .aboutInfo()
      .then((info) => setTechnical(technicalInfoLine(info)))
      .catch(() => {})
  }, [])

  // In kleinen Fenstern stünde der Hinweis unter dem Rand
  useEffect(() => {
    if (result === 'handed-over') handedOverRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [result])

  const prepare = async (): Promise<void> => {
    setSending(true)
    setResult(null)
    try {
      const { status } = await window.api.feedback.compose(draft)
      setResult(status)
    } catch {
      // Ohne Protokoll: die Meldung kann den Text enthalten
      setResult('failed')
    } finally {
      setSending(false)
    }
  }

  return (
    <div>
      <p className="mb-3 mt-0.5 text-sm text-text-secondary">
        Sie brauchen kein Konto. TheraScript öffnet eine fertige E-Mail in Ihrem E-Mail-Programm.
        Dort prüfen und senden Sie sie. TheraScript selbst verschickt nichts.
      </p>
      <Notice tone="warn">
        Bitte keine Angaben zu Klient:innen: keine Namen, Daten, Diagnosen, Textstellen oder
        Bildschirmfotos aus Sitzungen.
      </Notice>

      <div className="mt-3.5">
        <Segmented
          label="Art der Nachricht"
          options={FEEDBACK_KINDS}
          value={draft.kind}
          onChange={(kind) => updateFeedbackDraft({ kind })}
        />
      </div>
      <textarea
        aria-label="Nachricht"
        placeholder={placeholder}
        value={draft.text}
        maxLength={FEEDBACK_MAX_LENGTH}
        onChange={(event) => {
          setResult(null)
          updateFeedbackDraft({ text: event.target.value })
        }}
        className="mt-2.5 block h-[84px] w-full resize-none rounded-lg border border-border-strong bg-surface-0 px-2.5 py-2 text-sm text-text-primary outline-none focus:border-primary focus:ring-1 focus:ring-primary [@media(min-height:700px)]:h-[120px]"
      />
      <div className="text-right text-xs text-text-secondary">
        {draft.text.length.toLocaleString('de-CH')} / {FEEDBACK_MAX_LENGTH.toLocaleString('de-CH')}
      </div>

      <label className="mt-2.5 flex items-start gap-2.5 text-sm">
        <input
          type="checkbox"
          aria-label="Technische Angaben mitschicken"
          aria-describedby={technicalId}
          checked={draft.includeTechnicalInfo}
          onChange={(event) => updateFeedbackDraft({ includeTechnicalInfo: event.target.checked })}
          className="mt-[3px]"
        />
        <span>
          <span className="font-semibold text-text-primary">Technische Angaben mitschicken</span>
          <span id={technicalId} className="block text-text-secondary">
            {technical ?? 'Wird geladen…'}
          </span>
        </span>
      </label>

      {result === 'failed' && (
        <Notice tone="error" role="alert" className="mt-3">
          Es liess sich kein E-Mail-Programm öffnen. Schreiben Sie an {address}.
        </Notice>
      )}

      <div className="mt-3.5">
        <button
          type="button"
          className={settingsButtonPrimary}
          disabled={sending || draft.text.trim().length === 0}
          onClick={prepare}
        >
          E-Mail vorbereiten
        </button>
      </div>

      {result === 'handed-over' && (
        <div ref={handedOverRef} className="mt-3.5">
          <Notice tone="info" icon={Mail} role="status">
            <div className="font-semibold">An Ihr E-Mail-Programm übergeben.</div>
            <div>
              Gesendet ist die Nachricht erst, wenn Sie dort auf «Senden» klicken. Nichts geöffnet?
              Schreiben Sie an {address}.
            </div>
          </Notice>
        </div>
      )}
    </div>
  )
}
