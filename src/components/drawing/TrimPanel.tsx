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

import { useMemo, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useI18n } from '../../i18n/i18nContext'
import { checkOutlines, repairOutlines, type CheckedOutline } from '../../sketch/outlineCheck'
import { trimAt, type Trim } from '../../sketch/trimOutline'
import { replaceOutlines } from '../../store/helpers/drawnShapes'
import { applyOutlineRepair } from '../../store/helpers/outlineEdits'
import { useProjectStore } from '../../store/projectStore'
import type { Project } from '../../types/project'
import { CanvasWorkflowPanel } from '../canvas/CanvasWorkflowPanel'
import { profilesPath } from './canvasFrame'
import { CheckField, CloseAction, PanelNote } from './DrawingFields'
import { DrawingOverlay, PointerSurface } from './DrawingOverlay'
import { panelProps, type DrawingPanelProps } from './panelTypes'
import { checkSubject, drawingScale, trimSubject } from './toolSubject'

/** Screen pixels between the pointer and the line it takes. */
const REACH = 10

/** Joins the ends that now meet at the places where lines crossed, so what is left is one outline again. */
function joinLeftovers(project: Project, touched: ReadonlySet<string>): Project {
  const limits = { maxGap: 1e-3 * drawingScale(project), tolerance: 1e-6 }
  const open: CheckedOutline[] = checkSubject(project, []).filter(({ profile, editable }) => editable && !profile.closed)
  const meeting = checkOutlines(open, limits).filter((issue) => issue.kind === 'gap' && issue.ids.some((id) => touched.has(id)))
  return meeting.length > 0 ? applyOutlineRepair(project, repairOutlines(open, meeting, limits)) : project
}

export function TrimPanel({ project, frame, panel, onClose }: DrawingPanelProps) {
  const { t } = useI18n()
  const applyDrawingEdit = useProjectStore((state) => state.applyDrawingEdit)
  const [join, setJoin] = useState(true)
  const [aimed, setAimed] = useState<{ project: Project; trim: Trim } | null>(null)
  const outlines = useMemo(() => trimSubject(project), [project])
  // After a cut or an undo the old mark no longer fits.
  const trim = aimed?.project === project ? aimed.trim : null

  function find(event: ReactPointerEvent): Trim | null {
    return frame ? trimAt(outlines, frame.toWorld(event), (REACH * frame.ratio) / frame.vt.scale, drawingScale(project)) : null
  }
  function aim(event: ReactPointerEvent) {
    const found = find(event)
    setAimed(found && { project, trim: found })
  }
  function cut(event: ReactPointerEvent) {
    const found = event.button === 0 ? find(event) : null
    if (!found) return
    applyDrawingEdit((current) => {
      const before = new Set(current.features.map((feature) => feature.id))
      const next = replaceOutlines(current, new Map([[found.id, found.left]]))
      const touched = new Set([found.id, ...next.features.map((feature) => feature.id).filter((id) => !before.has(id))])
      return join ? joinLeftovers(next, touched) : next
    })
  }

  return (
    <>
      <CanvasWorkflowPanel title={t('drawing.trim.title')} {...panelProps(panel)} actions={<CloseAction onClose={onClose} />}>
        <CheckField label={t('drawing.trim.join')} checked={join} onChange={setJoin} />
        <PanelNote>{t('drawing.trim.hint')}</PanelNote>
      </CanvasWorkflowPanel>
      {frame && (
        <DrawingOverlay frame={frame}>
          <PointerSurface frame={frame} label={t('drawing.trim.title')} onPointerMove={aim} onPointerUp={cut} onPointerLeave={() => setAimed(null)} />
          {trim && <path className="drawing-overlay__cut" d={profilesPath([trim.gone], frame.vt)} strokeWidth={4 * frame.ratio} data-testid="drawing-trim" />}
        </DrawingOverlay>
      )}
    </>
  )
}
