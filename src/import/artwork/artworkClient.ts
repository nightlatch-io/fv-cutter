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

/** Main-thread side of the artwork worker. */

import { ArtworkError, type Artwork } from './artwork'
import type { ArtworkRequest, ArtworkResponse } from './artwork.worker'

/** Reads one page. Aborting ends the worker, which is the only way to stop a program that runs away. */
export function readArtworkFile(bytes: ArrayBuffer, page: number, signal: AbortSignal): Promise<Artwork> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./artwork.worker.ts', import.meta.url), { type: 'module' })
    const finish = (): void => {
      worker.terminate()
      signal.removeEventListener('abort', stop)
    }
    const stop = (): void => {
      finish()
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal.addEventListener('abort', stop)
    worker.onmessage = ({ data }: MessageEvent<ArtworkResponse | Record<string, never>>) => {
      // pdf.js greets whoever started the worker it finds itself in.
      if (!('artwork' in data) && !('error' in data)) return
      finish()
      if ('artwork' in data) resolve(data.artwork)
      else reject(new ArtworkError(data.error, data.detail))
    }
    worker.onerror = (event) => {
      finish()
      reject(new ArtworkError('unreadable', event.message))
    }
    const request: ArtworkRequest = { bytes, page }
    worker.postMessage(request)
  })
}
