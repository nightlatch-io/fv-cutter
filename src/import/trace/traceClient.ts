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

/** Main-thread side of the tracing worker, so a large picture never holds up a slider. */

import type { TraceImage } from './traceImage'
import type { PictureTraceResult, PictureTraceSettings } from './tracePicture'
import type { TraceRequest } from './trace.worker'

export interface PictureTracer {
  /** Settings sent while a trace is running wait for it, and only the newest of them are used. */
  trace: (settings: PictureTraceSettings) => void
  close: () => void
}

export function openPictureTracer(image: TraceImage, onResult: (result: PictureTraceResult, settings: PictureTraceSettings) => void): PictureTracer {
  const worker = new Worker(new URL('./trace.worker.ts', import.meta.url), { type: 'module' })
  const send = (request: TraceRequest): void => worker.postMessage(request)
  let running: PictureTraceSettings | null = null
  let waiting: PictureTraceSettings | null = null
  const start = (settings: PictureTraceSettings): void => {
    running = settings
    send({ settings })
  }
  worker.onmessage = ({ data }: MessageEvent<PictureTraceResult>) => {
    const done = running
    running = null
    if (done) onResult(data, done)
    if (waiting) start(waiting)
    waiting = null
  }
  send({ image: { width: image.width, height: image.height, cols: image.cols, rows: image.rows, gray: image.gray, alpha: image.alpha, rgb: image.rgb } })
  return {
    trace: (settings) => {
      if (running) waiting = settings
      else start(settings)
    },
    close: () => worker.terminate(),
  }
}
