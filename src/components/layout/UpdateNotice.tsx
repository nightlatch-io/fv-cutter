/**
 * Copyright 2026 Franja (Frank) Povazanj
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/** Corner notice for in-app updates. The states live in `platform/appUpdate.ts`. */

import { useI18n } from '../../i18n/i18nContext'
import { platform } from '../../platform'
import { useUpdateStore } from '../../platform/appUpdate'
import { appUpdateFlow } from '../../platform/desktopUpdate'
import { RELEASES_URL } from '../../projectLinks'
import './update-notice.css'

export function UpdateNotice() {
  const { t } = useI18n()
  const state = useUpdateStore((store) => store.state)
  if (state.kind === 'hidden') return null

  const later = (
    <button className="btn-secondary" type="button" onClick={() => appUpdateFlow.dismiss()}>
      {t(state.kind === 'available' || state.kind === 'ready' ? 'shell.update.later' : 'shell.update.close')}
    </button>
  )

  return (
    <section className="update-notice" role="status" aria-live="polite" data-testid="update-notice">
      {state.kind === 'checking' && <p>{t('shell.update.checking')}</p>}

      {state.kind === 'current' && (
        <>
          <p>{t('shell.update.current', { version: state.version })}</p>
          <div className="update-notice__actions">{later}</div>
        </>
      )}

      {state.kind === 'available' && (
        <>
          <strong>{t('shell.update.available', { version: state.version })}</strong>
          {state.notes && <pre className="update-notice__notes">{state.notes}</pre>}
          <div className="update-notice__actions">
            {later}
            <button className="btn-primary" type="button" onClick={() => void appUpdateFlow.install()}>
              {t('shell.update.install')}
            </button>
          </div>
        </>
      )}

      {state.kind === 'downloading' && (
        <>
          <p>{t('shell.update.downloading', { version: state.version })}</p>
          <progress max={100} value={state.percent ?? undefined} aria-label={t('shell.update.downloading', { version: state.version })} />
        </>
      )}

      {state.kind === 'ready' && (
        <>
          <p>{t('shell.update.ready', { version: state.version })}</p>
          <div className="update-notice__actions">
            {later}
            <button className="btn-primary" type="button" onClick={() => void appUpdateFlow.restartNow()}>
              {t('shell.update.restart')}
            </button>
          </div>
        </>
      )}

      {state.kind === 'installing' && <p>{t('shell.update.installing', { version: state.version })}</p>}

      {state.kind === 'failed' && (
        <>
          <strong>{t(state.during === 'check' ? 'shell.update.checkFailed' : 'shell.update.installFailed')}</strong>
          <p className="update-notice__detail">{state.message}</p>
          <div className="update-notice__actions">
            {later}
            <button className="btn-secondary" type="button" onClick={() => void platform.openExternal(RELEASES_URL)}>
              {t('shell.update.openDownloads')}
            </button>
          </div>
        </>
      )}
    </section>
  )
}
