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

import type { PointerEventHandler, ReactNode } from 'react'
import type { Point } from '../../types/project'
import { worldToCanvas } from '../canvas/viewTransform'
import type { CanvasFrame } from './canvasFrame'
import { useOverlayDrag } from './useOverlayDrag'

/** An SVG over the canvas, in canvas pixels. Only what asks for it takes the pointer. */
export function DrawingOverlay({ frame, children }: { frame: CanvasFrame; children: ReactNode }) {
  const { size } = frame
  return (
    <svg
      className="drawing-overlay"
      viewBox={`0 0 ${size.width} ${size.height}`}
      style={{ left: size.left, top: size.top, width: size.cssWidth, height: size.cssHeight }}
    >
      {children}
    </svg>
  )
}

export function DragDot({ frame, point, label, square = false, onDrag }: {
  frame: CanvasFrame
  point: Point
  label: string
  square?: boolean
  onDrag: (point: Point) => void
}) {
  const drag = useOverlayDrag(frame, { onMove: onDrag, onEnd: onDrag })
  const { cx, cy } = worldToCanvas(point, frame.vt)
  const r = 5.5 * frame.ratio
  return (
    <g className="drawing-overlay__dot" role="button" aria-label={label} {...drag}>
      {/* A larger invisible target, so a finger can take the dot. */}
      <circle cx={cx} cy={cy} r={r * 2.4} className="drawing-overlay__reach" />
      {square
        ? <rect x={cx - r} y={cy - r} width={r * 2} height={r * 2} className="drawing-overlay__mark" />
        : <circle cx={cx} cy={cy} r={r} className="drawing-overlay__mark" />}
    </g>
  )
}

/** Takes the pointer over the whole drawing, for tools that draw or click anywhere. The wheel still zooms. */
export function PointerSurface({ frame, label, ...handlers }: {
  frame: CanvasFrame
  label: string
  onPointerDown?: PointerEventHandler
  onPointerMove?: PointerEventHandler
  onPointerUp?: PointerEventHandler
  onPointerCancel?: PointerEventHandler
  onPointerLeave?: PointerEventHandler
}) {
  return (
    <rect
      className="drawing-overlay__surface"
      data-testid="drawing-surface"
      aria-label={label}
      width={frame.size.width}
      height={frame.size.height}
      onWheel={(event) => frame.passWheel(event.nativeEvent)}
      {...handlers}
    />
  )
}
