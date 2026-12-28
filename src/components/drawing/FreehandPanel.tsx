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

import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useI18n } from '../../i18n/i18nContext'
import { freehandOutline } from '../../sketch/refit'
import { insertShapes } from '../../store/helpers/drawnShapes'
import { useProjectStore } from '../../store/projectStore'
import type { Point } from '../../types/project'
import { CanvasWorkflowPanel } from '../canvas/CanvasWorkflowPanel'
import { worldToCanvas } from '../canvas/viewTransform'
import { CloseAction, PanelNote } from './DrawingFields'
import { DrawingOverlay, PointerSurface } from './DrawingOverlay'
import { panelProps, type DrawingPanelProps } from './panelTypes'

/** Screen pixels: ends this close are joined. */
const CLOSE_WITHIN = 14

export function FreehandPanel({ frame, panel, onClose }: DrawingPanelProps) {
  const { t } = useI18n()
  const applyDrawingEdit = useProjectStore((state) => state.applyDrawingEdit)
  /** How much of the hand's shake is taken out, in screen pixels: what looks smooth depends on the zoom. */
  const [smoothing, setSmoothing] = useState(3)
  const [stroke, setStroke] = useState<Point[]>([])
  const points = useRef<Point[]>([])
  const pointer = useRef<number | null>(null)

  function begin(event: ReactPointerEvent) {
    if (!frame || event.button !== 0 || pointer.current !== null) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    pointer.current = event.pointerId
    points.current = [frame.toWorld(event)]
  }
  function extend(event: ReactPointerEvent) {
    if (!frame || pointer.current !== event.pointerId) return
    points.current.push(frame.toWorld(event))
    setStroke([...points.current])
  }
  function drop() {
    pointer.current = null
    points.current = []
    setStroke([])
  }
  function end(event: ReactPointerEvent) {
    if (!frame || pointer.current !== event.pointerId) return
    const pixel = frame.ratio / frame.vt.scale
    const profile = freehandOutline(points.current, smoothing * pixel, CLOSE_WITHIN * pixel)
    drop()
    if (!profile) return
    const name = t('drawing.freehand.name')
    const { project } = useProjectStore.getState()
    const added = insertShapes(project, [{ profile, name }], name)
    applyDrawingEdit(() => added.project, added.ids)
  }

  const path = frame ? stroke.map((point, index) => {
    const { cx, cy } = worldToCanvas(point, frame.vt)
    return `${index ? 'L' : 'M'}${cx} ${cy}`
  }).join('') : ''
  return (
    <>
      <CanvasWorkflowPanel title={t('drawing.freehand.title')} {...panelProps(panel)} actions={<CloseAction onClose={onClose} />}>
        <label className="canvas-workflow-panel__field">
          <span>{t('drawing.freehand.smoothing')}</span>
          <input type="range" min={0.5} max={12} step={0.5} value={smoothing} onChange={(event) => setSmoothing(event.currentTarget.valueAsNumber)} />
        </label>
        <PanelNote>{t('drawing.freehand.hint')}</PanelNote>
      </CanvasWorkflowPanel>
      {frame && (
        <DrawingOverlay frame={frame}>
          <PointerSurface frame={frame} label={t('drawing.freehand.title')} onPointerDown={begin} onPointerMove={extend} onPointerUp={end} onPointerCancel={drop} />
          <path className="drawing-overlay__line" d={path} strokeWidth={2 * frame.ratio} />
        </DrawingOverlay>
      )}
    </>
  )
}
