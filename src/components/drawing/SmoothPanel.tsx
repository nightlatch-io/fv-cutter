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
import { REFIT_KINDS, refitOutline, type RefitKind } from '../../sketch/refit'
import { copyShapes } from '../../store/helpers/drawnShapes'
import { reshapeFeatures } from '../../store/helpers/outlineEdits'
import { useProjectStore } from '../../store/projectStore'
import type { SketchProfile } from '../../types/project'
import { CanvasWorkflowPanel } from '../canvas/CanvasWorkflowPanel'
import { profilesPath } from './canvasFrame'
import { ApplyActions, CheckField, NumberField, SelectField } from './DrawingFields'
import { DrawingOverlay } from './DrawingOverlay'
import { panelProps, type DrawingPanelProps } from './panelTypes'
import { reshapeSubject } from './toolSubject'

const pieces = (profiles: readonly SketchProfile[]): number => profiles.reduce((sum, profile) => sum + profile.segments.length, 0)

export function SmoothPanel({ project, sourceIds, frame, panel, onClose }: DrawingPanelProps) {
  const { t } = useI18n()
  const applyDrawingEdit = useProjectStore((state) => state.applyDrawingEdit)
  const [tolerance, setTolerance] = useState(project.meta.units === 'inch' ? 0.02 : 0.5)
  const [cornerAngle, setCornerAngle] = useState(45)
  const [kind, setKind] = useState<RefitKind>('curves')
  const [keep, setKeep] = useState(false)
  const subject = useMemo(() => reshapeSubject(project, sourceIds), [project, sourceIds])
  const preview = useMemo(() => (
    subject.outlines.map((outline) => refitOutline(outline, kind, { tolerance, cornerAngle }))
  ), [subject, kind, tolerance, cornerAngle])
  const empty = subject.outlines.length === 0

  function apply() {
    const start = keep ? copyShapes(project, subject.ids) : { project, ids: subject.ids }
    const result = reshapeFeatures(
      start.project, start.ids, (profile) => refitOutline(profile, kind, { tolerance, cornerAngle }),
      kind === 'curves' ? { kind: 'smooth', tolerance, cornerAngle } : undefined,
    )
    applyDrawingEdit(() => result.project, result.ids)
    onClose()
  }

  return (
    <>
      <CanvasWorkflowPanel title={t('drawing.smooth.title')} {...panelProps(panel)} actions={<ApplyActions disabled={empty} onApply={apply} onClose={onClose} />}>
        <SelectField label={t('drawing.smooth.kind')} value={kind} options={REFIT_KINDS.map((value) => ({ value, label: t(`drawing.smooth.kind.${value}`) }))} onChange={setKind} />
        <NumberField label={`${t('drawing.smooth.tolerance')} (${project.meta.units === 'inch' ? 'in' : 'mm'})`} value={tolerance} min={0.0001} onCommit={setTolerance} />
        <NumberField label={t('drawing.smooth.cornerAngle')} value={cornerAngle} min={1} max={179} onCommit={setCornerAngle} />
        <CheckField label={t('drawing.keepOriginals')} checked={keep} onChange={setKeep} />
        {empty
          ? <p className="canvas-workflow-panel__warning" role="alert">{t('drawing.nothing')}</p>
          : <p className="canvas-workflow-panel__summary">{t('drawing.smooth.result', { before: pieces(subject.outlines), after: pieces(preview) })}</p>}
        <p className="canvas-workflow-panel__hint">{t(kind === 'curves' ? 'drawing.smooth.hint' : 'drawing.outlinesHint')}</p>
      </CanvasWorkflowPanel>
      {frame && (
        <DrawingOverlay frame={frame}>
          <path className="drawing-overlay__preview" d={profilesPath(preview, frame.vt)} strokeWidth={2 * frame.ratio} data-testid="drawing-preview" />
        </DrawingOverlay>
      )}
    </>
  )
}
