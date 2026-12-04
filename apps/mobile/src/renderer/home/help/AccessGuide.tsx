import type { ReactNode } from 'react'
import type { AppPlatform } from '@genoffice/mobile-bridge/home'
import { useMobileLocale } from '../../i18n'
import './accessGuide.css'

export function AccessGuide({
  platform,
  folderAction,
}: {
  readonly platform?: AppPlatform
  readonly folderAction?: ReactNode
}) {
  const { t } = useMobileLocale()
  const cameraBody =
    platform === 'ios'
      ? 'homeAccessCameraIos'
      : platform === 'android'
        ? 'homeAccessCameraAndroid'
        : 'homeAccessCameraBody'

  return (
    <dl className="home-access-guide" data-testid="home-access-guide">
      <div>
        <dt>{t('homeAccessFiles')}</dt>
        <dd>{t('homeAccessFilesBody')}</dd>
      </div>
      <div>
        <dt>{t('homeAccessFolders')}</dt>
        <dd>
          {t('homeAccessFoldersBody')}
          {folderAction && <div className="home-access-folder-action">{folderAction}</div>}
        </dd>
      </div>
      <div>
        <dt>{t('homeAccessCamera')}</dt>
        <dd>{t(cameraBody)}</dd>
      </div>
      <div>
        <dt>{t('homeAccessInternet')}</dt>
        <dd>
          {t('homeAccessInternetBody')}
          {platform === 'android' && <p>{t('homeAccessInternetAndroid')}</p>}
        </dd>
      </div>
    </dl>
  )
}
