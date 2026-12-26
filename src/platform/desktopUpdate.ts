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

/** Connects the update flow to Tauri and the open project. Desktop only. */

import { platform } from './index'
import { useProjectStore } from '../store/projectStore'
import { createUpdateFlow, useUpdateStore } from './appUpdate'

const LAUNCH_CHECK_DELAY_MS = 4000
const CHECK_TIMEOUT_MS = 20000

export const appUpdateFlow = createUpdateFlow({
  currentVersion: () => platform.getAppVersion(),
  hasUnsavedChanges: () => useProjectStore.getState().dirty,
  confirmDiscardChanges: () => platform.confirmDiscardChanges(),

  async check() {
    const { check } = await import('@tauri-apps/plugin-updater')
    const update = await check({ timeout: CHECK_TIMEOUT_MS })
    if (!update) return null
    return {
      version: update.version,
      notes: update.body ?? '',
      async download(onProgress) {
        let total = 0
        let received = 0
        let shown = -1
        await update.download((event) => {
          if (event.event === 'Started') total = event.data.contentLength ?? 0
          if (event.event !== 'Progress' || total <= 0) return
          received += event.data.chunkLength
          const percent = Math.min(100, Math.floor((received / total) * 100))
          if (percent === shown) return
          shown = percent
          onProgress(percent)
        })
      },
      install: () => update.install(),
    }
  },

  async restart() {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('restart_after_update')
  },
}, (state) => useUpdateStore.setState({ state }))

/** Schedules the launch check; returns its cancel function. */
export function scheduleLaunchUpdateCheck(): () => void {
  if (!platform.isDesktop || import.meta.env.DEV) return () => {}
  const timer = window.setTimeout(() => void appUpdateFlow.check({ quiet: true }), LAUNCH_CHECK_DELAY_MS)
  return () => window.clearTimeout(timer)
}
