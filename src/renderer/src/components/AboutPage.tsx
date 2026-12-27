import { useEffect, useState } from 'react'
import type { AboutInfo } from '../../../shared/types'
import { technicalInfoLine } from '../../../shared/utils/feedbackMail'
import AppLogo from './AppLogo'
import { Disclosure, SectionTitle, SettingsRow, SubHeading } from './settings/SettingsUi'
import { settingsButton } from './settings/settingsStyles'
import {
  DISTRIBUTED_MODEL_ACKNOWLEDGMENTS,
  SOFTWARE_ACKNOWLEDGMENTS,
  type Acknowledgment
} from '../constants/acknowledgments'

export default function AboutPage(): React.JSX.Element {
  const [info, setInfo] = useState<AboutInfo | null>(null)

  useEffect(() => {
    window.api.system.aboutInfo().then(setInfo)
  }, [])

  return (
    <div>
      {/* Version / Logo */}
      <div className="flex items-center gap-3.5">
        <AppLogo size={48} />
        <div>
          <SectionTitle>TheraScript v{info?.version ?? '…'}</SectionTitle>
          <p className="text-sm text-text-secondary">Open Source (MIT-Lizenz)</p>
        </div>
      </div>

      <SettingsRow label="Quellcode" className="mt-3.5 border-t">
        <button
          type="button"
          className={settingsButton}
          onClick={() => window.open('https://github.com/adbstyle/therascripter', '_blank')}
        >
          Auf GitHub ansehen
        </button>
      </SettingsRow>
      <SettingsRow
        label="System"
        description={
          info
            ? technicalInfoLine({
                osVersion: info.osVersion,
                chip: info.chip,
                totalMemoryGB: info.totalMemoryGB
              })
            : 'Wird geladen…'
        }
      />

      {/* Acknowledgments — mit Lizenzhinweisen (MIT/Apache verlangen den Text bei Weitergabe) */}
      <SubHeading>Acknowledgments</SubHeading>
      <AcknowledgmentList title="Software" items={SOFTWARE_ACKNOWLEDGMENTS} />
      <AcknowledgmentList title="Modelle" items={DISTRIBUTED_MODEL_ACKNOWLEDGMENTS} />
    </div>
  )
}

function AcknowledgmentList({
  title,
  items
}: {
  title: string
  items: Acknowledgment[]
}): React.JSX.Element {
  return (
    <div>
      <p className="mt-2.5 text-xs font-semibold text-text-secondary">{title}</p>
      {items.map((item) => (
        <AcknowledgmentItem key={item.name} item={item} />
      ))}
    </div>
  )
}

// Lizenztext erst beim Aufklappen rendern — sonst hängen alle Texte (~40 KB)
// bei jedem Besuch der Über-Seite im DOM.
function AcknowledgmentItem({ item }: { item: Acknowledgment }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <Disclosure
      title={item.name}
      meta={item.license}
      open={open}
      onToggle={() => setOpen((value) => !value)}
      lazy
    >
      <p>{item.description}</p>
      <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap text-xs">{item.notice}</pre>
    </Disclosure>
  )
}
