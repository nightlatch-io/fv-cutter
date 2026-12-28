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
import { CORNER_STYLES, shapeCorners, type CornerSettings, type CornerStyle } from '../../sketch/corners'
import { reshapeFeatures } from '../../store/helpers/outlineEdits'
import { useProjectStore } from '../../store/projectStore'
import { CanvasWorkflowPanel } from '../canvas/CanvasWorkflowPanel'
import { profilesPath } from './canvasFrame'
import { ApplyActions, NumberField, PanelNote, SelectField } from './DrawingFields'
import { DrawingOverlay } from './DrawingOverlay'
import { panelProps, type DrawingPanelProps } from './panelTypes'
import { reshapeSubject } from './toolSubject'

const WHICH: readonly CornerSettings['which'][] = ['all', 'outer', 'inner']

export function CornersPanel({ project, sourceIds, frame, panel, onClose }: DrawingPanelProps) {
  const { t } = useI18n()
  const { units } = project.meta
  const applyDrawingEdit = useProjectStore((state) => state.applyDrawingEdit)
  const [style, setStyle] = useState<CornerStyle>('round')
  const [size, setSize] = useState(units === 'inch' ? 0.125 : 3)
  const [which, setWhich] = useState<CornerSettings['which']>('all')
  const subject = useMemo(() => reshapeSubject(project, sourceIds), [project, sourceIds])
  const results = useMemo(() => subject.outlines.map((outline) => shapeCorners(outline, { style, size, which })), [subject, style, size, which])
  const changed = results.reduce((sum, result) => sum + result.changed, 0)
  const skipped = results.reduce((sum, result) => sum + result.skipped, 0)
  const relief = style === 'dogbone' || style === 'tbone'

  function apply() {
    const result = reshapeFeatures(project, subject.ids, (profile) => shapeCorners(profile, { style, size, which }).profile)
    applyDrawingEdit(() => result.project, result.ids)
    onClose()
  }

  return (
    <>
      <CanvasWorkflowPanel title={t('drawing.corners.title')} {...panelProps(panel)} actions={<ApplyActions disabled={changed === 0} onApply={apply} onClose={onClose} />}>
        <SelectField label={t('drawing.corners.style')} value={style} options={CORNER_STYLES.map((value) => ({ value, label: t(`drawing.corners.style.${value}`) }))} onChange={setStyle} />
        <NumberField label={`${t(relief ? 'drawing.corners.bitRadius' : style === 'chamfer' ? 'drawing.corners.length' : 'drawing.corners.radius')} (${units === 'inch' ? 'in' : 'mm'})`} value={size} min={0.0001} onCommit={setSize} />
        <SelectField label={t('drawing.corners.which')} value={which} options={WHICH.map((value) => ({ value, label: t(`drawing.corners.which.${value}`) }))} onChange={setWhich} />
        <p className="canvas-workflow-panel__summary">{t('drawing.corners.result', { count: changed })}</p>
        <PanelNote problem={skipped > 0 ? t('drawing.corners.skipped', { count: skipped }) : null}>{t(relief ? 'drawing.corners.reliefHint' : 'drawing.corners.hint')}</PanelNote>
      </CanvasWorkflowPanel>
      {frame && (
        <DrawingOverlay frame={frame}>
          <path className="drawing-overlay__preview" d={profilesPath(results.map(({ profile }) => profile), frame.vt)} strokeWidth={2 * frame.ratio} data-testid="drawing-preview" />
        </DrawingOverlay>
      )}
    </>
  )
}
