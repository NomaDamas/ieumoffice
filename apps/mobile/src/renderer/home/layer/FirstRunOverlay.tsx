import { useEffect, useId, useRef, useState } from 'react'
import { linkFolder, type AppPlatform } from '@genoffice/mobile-bridge/home'
import { isMobileCommandError } from '@genoffice/mobile-bridge/transport'
import { Button } from '../../ds'
import { useMobileLocale } from '../../i18n'
import { useBackLayer } from '../../shell/backStack'
import type { HomeHost } from '../homeHost'
import { AccessGuide } from '../help/AccessGuide'
import './layer.css'

export interface FirstRunOverlayProps {
  readonly host: HomeHost
  readonly platform?: AppPlatform
  /** Finished or closed with Back: the guide does not show again. */
  readonly onFinish: () => void
}

export function FirstRunOverlay({ host, platform, onFinish }: FirstRunOverlayProps) {
  const { t } = useMobileLocale()
  const [step, setStep] = useState<'welcome' | 'access'>('welcome')
  const [linking, setLinking] = useState(false)
  const headingId = useId()
  const headingRef = useRef<HTMLHeadingElement | null>(null)

  // The system picker handles Back while it is open.
  useBackLayer(true, () => {
    if (!linking) onFinish()
  })

  useEffect(() => {
    headingRef.current?.focus()
  }, [step])

  const connect = async () => {
    setLinking(true)
    try {
      await linkFolder(host.client)
      void host.refreshHome()
    } catch (error) {
      if (!isMobileCommandError(error) || error.code !== 'USER_CANCELLED') {
        host.showToast({ message: t('homeSetFailed'), tone: 'error' })
      }
    } finally {
      setLinking(false)
    }
  }

  return (
    <div
      className="home-run-first"
      role="dialog"
      aria-modal="true"
      aria-labelledby={headingId}
      data-testid="home-run-first"
      data-step={step}
    >
      <section className="home-run-first-card">
        <h2 id={headingId} ref={headingRef} tabIndex={-1} className="home-run-first-title">
          {t(step === 'welcome' ? 'homeRunWelcomeTitle' : 'homeRunAccessTitle')}
        </h2>
        {step === 'welcome' ? (
          <p className="home-run-first-body">{t('homeRunWelcomeBody')}</p>
        ) : (
          <AccessGuide
            platform={platform}
            folderAction={
              <Button
                data-testid="home-run-first-pick"
                busy={linking}
                onClick={() => void connect()}
              >
                {t('homeSetFolderLink')}
              </Button>
            }
          />
        )}
        <div className="home-run-first-actions">
          {step === 'welcome' ? (
            <>
              <Button
                variant="primary"
                data-testid="home-run-first-next"
                onClick={() => setStep('access')}
              >
                {t('homeRunNext')}
              </Button>
              <Button variant="ghost" data-testid="home-run-first-skip" onClick={onFinish}>
                {t('homeRunSkip')}
              </Button>
            </>
          ) : (
            <Button
              variant="primary"
              data-testid="home-run-first-start"
              disabled={linking}
              onClick={onFinish}
            >
              {t('homeRunStart')}
            </Button>
          )}
        </div>
      </section>
    </div>
  )
}
