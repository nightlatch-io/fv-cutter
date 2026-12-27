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

import { useState } from 'react'
import { useI18n } from '../../i18n/i18nContext'
import { activeOriginInStock, faceOffsets } from '../../store/helpers/activeFace'
import { addGuideline, moveGuideline, removeGuideline } from '../../store/helpers/drawingLayers'
import { useProjectStore } from '../../store/projectStore'
import { getProfileBounds, type Guideline, type Project } from '../../types/project'
import { formatLength } from '../../utils/units'
import { Icon } from '../Icon'
import { CanvasWorkflowAction } from '../canvas/CanvasWorkflowAction'
import { CanvasWorkflowPanel } from '../canvas/CanvasWorkflowPanel'
import { worldToCanvas } from '../canvas/viewTransform'
import type { CanvasFrame } from './canvasFrame'
import { CloseAction, NumberField } from './DrawingFields'
import { DrawingOverlay } from './DrawingOverlay'
import { useOverlayDrag } from './useOverlayDrag'
import { panelProps, type DrawingPanelProps } from './panelTypes'

/** Reads and writes guideline positions as machine coordinates: from the origin, with Y pointing up. */
function machinePositions(project: Project) {
  const origin = activeOriginInStock(project)
  const offsets = faceOffsets(project)
  return {
    read: ({ axis }: Pick<Guideline, 'axis'>, position: number) => (
      axis === 'x' ? offsets.x(position - origin.x) : offsets.y(origin.y - position)
    ),
    write: ({ axis }: Pick<Guideline, 'axis'>, value: number) => (
      axis === 'x' ? origin.x + offsets.x(value) : origin.y - offsets.y(value)
    ),
  }
}

function GuidelineMark({ guide, project, frame, movable }: { guide: Guideline; project: Project; frame: CanvasFrame; movable: boolean }) {
  const [dragged, setDragged] = useState<number | null>(null)
  const applyDrawingEdit = useProjectStore((state) => state.applyDrawingEdit)
  const drag = useOverlayDrag(frame, {
    onMove: (point) => setDragged(point[guide.axis]),
    onEnd: (point) => {
      setDragged(null)
      const { read, write } = machinePositions(project)
      // Dropped on a round number, as shown while dragging.
      const step = 10 ** Math.floor(Math.log10(2 * frame.ratio / frame.vt.scale))
      const position = write(guide, Math.round(read(guide, point[guide.axis]) / step) * step)
      applyDrawingEdit((current) => moveGuideline(current, guide.id, position))
    },
    onCancel: () => setDragged(null),
  })
  const position = dragged ?? guide.position
  const { cx, cy } = worldToCanvas(guide.axis === 'x' ? { x: position, y: 0 } : { x: 0, y: position }, frame.vt)
  const { width, height } = frame.size
  const line = guide.axis === 'x' ? { x1: cx, x2: cx, y1: 0, y2: height } : { x1: 0, x2: width, y1: cy, y2: cy }
  const text = formatLength(machinePositions(project).read(guide, position), project.meta.units, { maximumFractionDigits: 2 })
  return (
    <g className={`drawing-overlay__guide ${movable ? 'drawing-overlay__guide--movable' : ''} drawing-overlay__guide--${guide.axis}`} data-guideline={guide.id} {...(movable ? drag : {})}>
      {movable && <line {...line} className="drawing-overlay__reach" strokeWidth={14 * frame.ratio} />}
      <line {...line} className="drawing-overlay__guide-line" strokeWidth={frame.ratio} strokeDasharray={`${8 * frame.ratio} ${4 * frame.ratio}`} />
      {dragged !== null && (
        <text
          x={guide.axis === 'x' ? cx + 6 * frame.ratio : width / 2}
          y={guide.axis === 'x' ? height / 2 : cy - 6 * frame.ratio}
          fontSize={12 * frame.ratio}
        >
          {text}
        </text>
      )}
    </g>
  )
}

/** The project's guidelines, always shown; they can be dragged while their panel is open. */
export function GuidelineLayer({ project, frame, movable }: { project: Project; frame: CanvasFrame; movable: boolean }) {
  const guides = project.guidelines ?? []
  if (guides.length === 0) return null
  return (
    <DrawingOverlay frame={frame}>
      {guides.map((guide) => <GuidelineMark key={guide.id} guide={guide} project={project} frame={frame} movable={movable} />)}
    </DrawingOverlay>
  )
}

export function GuidelinesPanel({ project, panel, onClose }: DrawingPanelProps) {
  const { t } = useI18n()
  const applyDrawingEdit = useProjectStore((state) => state.applyDrawingEdit)
  const guides = project.guidelines ?? []
  const { read, write } = machinePositions(project)

  function add(axis: Guideline['axis']) {
    const { minX, maxX, minY, maxY } = getProfileBounds(project.stock.profile)
    applyDrawingEdit((current) => addGuideline(current, axis, axis === 'x' ? (minX + maxX) / 2 : (minY + maxY) / 2))
  }

  return (
    <CanvasWorkflowPanel title={t('drawing.guides.title')} {...panelProps(panel)} actions={<CloseAction onClose={onClose} />}>
      <div className="drawing-panel__row">
        <CanvasWorkflowAction label={t('drawing.guides.addVertical')} onClick={() => add('x')} />
        <CanvasWorkflowAction label={t('drawing.guides.addHorizontal')} onClick={() => add('y')} />
      </div>
      {guides.map((guide) => (
        <div key={guide.id} className="drawing-panel__row">
          <NumberField
            label={t(guide.axis === 'x' ? 'drawing.guides.vertical' : 'drawing.guides.horizontal')}
            value={read(guide, guide.position)}
            onCommit={(value) => applyDrawingEdit((current) => moveGuideline(current, guide.id, write(guide, value)))}
          />
          <button type="button" className="drawing-panel__icon" aria-label={t('drawing.guides.remove')} title={t('drawing.guides.remove')} onClick={() => applyDrawingEdit((current) => removeGuideline(current, guide.id))}>
            <Icon id="trash" size={16} />
          </button>
        </div>
      ))}
      <p className="canvas-workflow-panel__hint">{t('drawing.guides.hint')}</p>
    </CanvasWorkflowPanel>
  )
}
