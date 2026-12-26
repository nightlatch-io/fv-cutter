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

/**
 * In-app updates for the installed desktop app.
 *
 * The app looks once shortly after launch, and whenever the user picks "Check
 * for Updates…". Nothing is downloaded or installed until the user asks.
 * `components/layout/UpdateNotice.tsx` renders this state. The Tauri updater
 * reads `latest.json` from the newest GitHub release and refuses any package
 * that is not signed with the project's key.
 */

import { create } from 'zustand'

export interface PendingUpdate {
  version: string
  notes: string
  download(onProgress: (percent: number | null) => void): Promise<void>
  /** On Windows this starts the installer and the app exits here. */
  install(): Promise<void>
}

/** What the update flow needs from the app around it; faked in tests. */
export interface UpdateHost {
  currentVersion(): Promise<string>
  check(): Promise<PendingUpdate | null>
  hasUnsavedChanges(): boolean
  confirmDiscardChanges(): Promise<boolean>
  restart(): Promise<void>
}

export type UpdateState =
  | { kind: 'hidden' }
  | { kind: 'checking' }
  | { kind: 'current'; version: string }
  | { kind: 'available'; version: string; notes: string }
  | { kind: 'downloading'; version: string; percent: number | null }
  /** Downloaded, but held back because the project has unsaved changes. */
  | { kind: 'ready'; version: string }
  | { kind: 'installing'; version: string }
  | { kind: 'failed'; during: 'check' | 'install'; message: string }

export const useUpdateStore = create<{ state: UpdateState }>(() => ({ state: { kind: 'hidden' } }))

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createUpdateFlow(host: UpdateHost, setState: (state: UpdateState) => void) {
  let pending: PendingUpdate | null = null
  let downloaded = false
  let busy = false

  async function exclusively(work: () => Promise<void>): Promise<void> {
    if (busy) return
    busy = true
    try {
      await work()
    } finally {
      busy = false
    }
  }

  async function installPending(update: PendingUpdate): Promise<void> {
    setState({ kind: 'installing', version: update.version })
    await update.install()
    await host.restart()
  }

  function guarded(work: () => Promise<void>): Promise<void> {
    return exclusively(async () => {
      try {
        await work()
      } catch (error) {
        setState({ kind: 'failed', during: 'install', message: errorText(error) })
      }
    })
  }

  return {
    /** `quiet` is the check at launch: it only speaks up when there is an update. */
    check(options: { quiet: boolean }): Promise<void> {
      return exclusively(async () => {
        if (pending && downloaded) {
          setState({ kind: 'ready', version: pending.version })
          return
        }
        if (!options.quiet) setState({ kind: 'checking' })
        try {
          pending = await host.check()
          if (pending) {
            setState({ kind: 'available', version: pending.version, notes: pending.notes })
          } else if (!options.quiet) {
            setState({ kind: 'current', version: await host.currentVersion() })
          }
        } catch (error) {
          if (!options.quiet) setState({ kind: 'failed', during: 'check', message: errorText(error) })
        }
      })
    },

    /** Download, then install and restart, unless that would lose unsaved work. */
    install(): Promise<void> {
      return guarded(async () => {
        const update = pending
        if (!update) return
        if (!downloaded) {
          setState({ kind: 'downloading', version: update.version, percent: null })
          await update.download((percent) =>
            setState({ kind: 'downloading', version: update.version, percent }))
          downloaded = true
        }
        if (host.hasUnsavedChanges()) {
          setState({ kind: 'ready', version: update.version })
          return
        }
        await installPending(update)
      })
    },

    /** The user pressed Restart on a downloaded update. */
    restartNow(): Promise<void> {
      return guarded(async () => {
        const update = pending
        if (!update || !downloaded) return
        if (host.hasUnsavedChanges() && !await host.confirmDiscardChanges()) return
        await installPending(update)
      })
    },

    dismiss(): void {
      if (!busy) setState({ kind: 'hidden' })
    },
  }
}

export type UpdateFlow = ReturnType<typeof createUpdateFlow>
