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
import { boundaryOf, parallelLine, type BoundaryKind } from '../../sketch/boundary'
import { insertShapes } from '../../store/helpers/drawnShapes'
import { useProjectStore } from '../../store/projectStore'
import type { SketchProfile } from '../../types/project'
import { CanvasWorkflowPanel } from '../canvas/CanvasWorkflowPanel'
import { profilesPath } from './canvasFrame'
import { ApplyActions, NumberField, PanelNote, SelectField } from './DrawingFields'
import { DrawingOverlay } from './DrawingOverlay'
import { panelProps, type DrawingPanelProps } from './panelTypes'
import { drawingScale, outlineSubject } from './toolSubject'

type Kind = BoundaryKind | 'beside'
type Side = 'left' | 'right' | 'both'
const KINDS: readonly Kind[] = ['around', 'band', 'box', 'beside']
const SIDES: readonly Side[] = ['left', 'right', 'both']

export function BoundaryPanel({ project, sourceIds, frame, panel, onClose }: DrawingPanelProps) {
  const { t } = useI18n()
  const { units } = project.meta
  const applyDrawingEdit = useProjectStore((state) => state.applyDrawingEdit)
  const outlines = useMemo(() => outlineSubject(project, sourceIds), [project, sourceIds])
  const [kind, setKind] = useState<Kind>(() => (outlines.length > 0 && outlines.every((outline) => !outline.closed) ? 'beside' : 'around'))
  const [side, setSide] = useState<Side>('left')
  const [distance, setDistance] = useState(units === 'inch' ? 0.25 : 5)
  const scale = drawingScale(project)
  const result = useMemo((): SketchProfile[] => {
    if (kind !== 'beside') return boundaryOf(outlines, kind, distance, scale)
    const sides = [...(side === 'right' ? [] : [distance]), ...(side === 'left' ? [] : [-distance])]
    return outlines.filter((outline) => !outline.closed).flatMap((line) => sides.flatMap((by) => parallelLine(line, by, scale) ?? []))
  }, [outlines, kind, side, distance, scale])

  function apply() {
    const name = t(kind === 'beside' ? 'drawing.boundary.lineName' : 'drawing.boundary.name')
    const added = insertShapes(project, result.map((profile, index) => ({ profile, name: result.length > 1 ? `${name} ${index + 1}` : name })), name)
    applyDrawingEdit(() => added.project, added.ids)
    onClose()
  }

  return (
    <>
      <CanvasWorkflowPanel title={t('drawing.boundary.title')} {...panelProps(panel)} actions={<ApplyActions disabled={result.length === 0} onApply={apply} onClose={onClose} />}>
        <SelectField label={t('drawing.boundary.kind')} value={kind} options={KINDS.map((value) => ({ value, label: t(`drawing.boundary.kind.${value}`) }))} onChange={setKind} />
        {kind === 'beside' && <SelectField label={t('drawing.boundary.side')} value={side} options={SIDES.map((value) => ({ value, label: t(`drawing.boundary.side.${value}`) }))} onChange={setSide} />}
        <NumberField label={`${t('drawing.boundary.distance')} (${units === 'inch' ? 'in' : 'mm'})`} value={distance} min={kind === 'beside' ? 0 : undefined} onCommit={setDistance} />
        <PanelNote problem={result.length === 0 ? t(kind === 'beside' ? 'drawing.boundary.linesNeeded' : 'drawing.boundary.none') : null}>
          {t(kind === 'beside' ? 'drawing.boundary.besideHint' : 'drawing.boundary.hint')}
        </PanelNote>
      </CanvasWorkflowPanel>
      {frame && (
        <DrawingOverlay frame={frame}>
          <path className={kind === 'beside' ? 'drawing-overlay__line' : 'drawing-overlay__preview'} d={profilesPath(result, frame.vt)} strokeWidth={2 * frame.ratio} data-testid="drawing-preview" />
        </DrawingOverlay>
      )}
    </>
  )
}
