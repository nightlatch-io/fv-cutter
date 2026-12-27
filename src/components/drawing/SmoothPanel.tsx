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

import { useMemo, useState } from 'react'
import { useI18n } from '../../i18n/i18nContext'
import { smoothOutline } from '../../sketch/smoothOutline'
import { reshapeFeatures } from '../../store/helpers/outlineEdits'
import { useProjectStore } from '../../store/projectStore'
import type { SketchProfile } from '../../types/project'
import { CanvasWorkflowPanel } from '../canvas/CanvasWorkflowPanel'
import { profilesPath } from './canvasFrame'
import { ApplyActions, NumberField } from './DrawingFields'
import { DrawingOverlay } from './DrawingOverlay'
import { panelProps, type DrawingPanelProps } from './panelTypes'
import { reshapeSubject } from './toolSubject'

const pieces = (profiles: readonly SketchProfile[]): number => profiles.reduce((sum, profile) => sum + profile.segments.length, 0)

export function SmoothPanel({ project, sourceIds, frame, panel, onClose }: DrawingPanelProps) {
  const { t } = useI18n()
  const applyDrawingEdit = useProjectStore((state) => state.applyDrawingEdit)
  const [tolerance, setTolerance] = useState(project.meta.units === 'inch' ? 0.02 : 0.5)
  const [cornerAngle, setCornerAngle] = useState(45)
  const subject = useMemo(() => reshapeSubject(project, sourceIds), [project, sourceIds])
  const preview = useMemo(() => (
    subject.outlines.map((outline) => smoothOutline(outline, { tolerance, cornerAngle }))
  ), [subject, tolerance, cornerAngle])
  const empty = subject.outlines.length === 0

  function apply() {
    const result = reshapeFeatures(project, subject.ids, (profile) => smoothOutline(profile, { tolerance, cornerAngle }))
    applyDrawingEdit(() => result.project, result.ids)
    onClose()
  }

  return (
    <>
      <CanvasWorkflowPanel title={t('drawing.smooth.title')} {...panelProps(panel)} actions={<ApplyActions disabled={empty} onApply={apply} onClose={onClose} />}>
        <NumberField label={`${t('drawing.smooth.tolerance')} (${project.meta.units === 'inch' ? 'in' : 'mm'})`} value={tolerance} min={0.0001} onCommit={setTolerance} />
        <NumberField label={t('drawing.smooth.cornerAngle')} value={cornerAngle} min={1} max={179} onCommit={setCornerAngle} />
        {empty
          ? <p className="canvas-workflow-panel__warning" role="alert">{t('drawing.nothing')}</p>
          : <p className="canvas-workflow-panel__summary">{t('drawing.smooth.result', { before: pieces(subject.outlines), after: pieces(preview) })}</p>}
        <p className="canvas-workflow-panel__hint">{t('drawing.smooth.hint')}</p>
      </CanvasWorkflowPanel>
      {frame && (
        <DrawingOverlay frame={frame}>
          <path className="drawing-overlay__preview" d={profilesPath(preview, frame.vt)} strokeWidth={2 * frame.ratio} data-testid="drawing-preview" />
        </DrawingOverlay>
      )}
    </>
  )
}
