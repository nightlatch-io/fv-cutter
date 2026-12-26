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

/** Module worker: keeps one picture and traces it with the settings it is sent. */

import type { TraceImage } from './traceImage'
import { tracePicture, type PictureTraceResult, type PictureTraceSettings } from './tracePicture'

export type TraceRequest = { image: TraceImage } | { settings: PictureTraceSettings }

interface DedicatedWorkerGlobal {
  onmessage: ((event: MessageEvent<TraceRequest>) => void) | null
  postMessage: (message: PictureTraceResult) => void
}

const workerScope = self as unknown as DedicatedWorkerGlobal
let image: TraceImage | null = null

workerScope.onmessage = ({ data }) => {
  if ('image' in data) image = data.image
  else if (image) workerScope.postMessage(tracePicture(image, data.settings))
}
