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

import { useRef, type PointerEvent as ReactPointerEvent } from 'react'
import type { Point } from '../../types/project'
import type { CanvasFrame } from './canvasFrame'

interface DragHandlers {
  onMove: (point: Point) => void
  onEnd: (point: Point) => void
  onCancel?: () => void
}

/** Pointer handlers that report a drag in drawing coordinates. */
export function useOverlayDrag(frame: CanvasFrame, { onMove, onEnd, onCancel }: DragHandlers) {
  const active = useRef<number | null>(null)
  const isActive = (event: ReactPointerEvent) => active.current === event.pointerId
  return {
    onPointerDown: (event: ReactPointerEvent) => {
      if (event.button !== 0 || active.current !== null) return
      event.preventDefault()
      event.stopPropagation()
      event.currentTarget.setPointerCapture(event.pointerId)
      active.current = event.pointerId
    },
    onPointerMove: (event: ReactPointerEvent) => {
      if (isActive(event)) onMove(frame.toWorld(event))
    },
    onPointerUp: (event: ReactPointerEvent) => {
      if (!isActive(event)) return
      active.current = null
      onEnd(frame.toWorld(event))
    },
    onPointerCancel: (event: ReactPointerEvent) => {
      if (!isActive(event)) return
      active.current = null
      onCancel?.()
    },
  }
}
