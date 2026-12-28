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
import { clipShapes, maskOutlines } from '../../store/helpers/drawnShapes'
import { useProjectStore } from '../../store/projectStore'
import { CanvasWorkflowPanel } from '../canvas/CanvasWorkflowPanel'
import { profilesPath } from './canvasFrame'
import { ApplyActions, PanelNote, SelectField } from './DrawingFields'
import { DrawingOverlay } from './DrawingOverlay'
import { panelProps, type DrawingPanelProps } from './panelTypes'
import { drawingScale, outlineSubject } from './toolSubject'

export function ClipPanel({ project, sourceIds, frame, panel, onClose }: DrawingPanelProps) {
  const { t } = useI18n()
  const applyDrawingEdit = useProjectStore((state) => state.applyDrawingEdit)
  const [keep, setKeep] = useState<'inside' | 'outside'>('inside')
  const masks = useMemo(() => (
    sourceIds.filter((id) => maskOutlines(project, id).length > 0)
      .map((id) => ({ value: id, label: project.features.find((feature) => feature.id === id)?.name ?? id }))
  ), [project, sourceIds])
  // The shape selected last cuts the others, as with the Cut command.
  const [chosen, setChosen] = useState<string | null>(null)
  const maskId = chosen ?? masks.at(-1)?.value ?? null
  const result = useMemo(() => (
    maskId && sourceIds.length > 1 ? clipShapes(project, sourceIds, maskId, keep, drawingScale(project)) : null
  ), [project, sourceIds, maskId, keep])
  const ready = result !== null && result.project !== project
  const preview = useMemo(() => {
    if (!result || !ready) return []
    const old = new Set(project.features.map((feature) => feature.id))
    // Pieces that came off a shape are new rows beside it.
    return outlineSubject(result.project, [...result.ids, ...result.project.features.filter((feature) => !old.has(feature.id)).map((feature) => feature.id)])
  }, [project, result, ready])

  function apply() {
    if (!result) return
    applyDrawingEdit(() => result.project, result.ids)
    onClose()
  }

  return (
    <>
      <CanvasWorkflowPanel title={t('drawing.clip.title')} {...panelProps(panel)} actions={<ApplyActions disabled={!ready} onApply={apply} onClose={onClose} />}>
        {masks.length > 0 && maskId && <SelectField label={t('drawing.clip.mask')} value={maskId} options={masks} onChange={setChosen} />}
        <SelectField
          label={t('drawing.clip.keep')}
          value={keep}
          options={[{ value: 'inside', label: t('drawing.clip.inside') }, { value: 'outside', label: t('drawing.clip.outside') }]}
          onChange={setKeep}
        />
        <PanelNote problem={result === null ? t('drawing.clip.needed') : null}>{t('drawing.clip.hint')}</PanelNote>
      </CanvasWorkflowPanel>
      {frame && (
        <DrawingOverlay frame={frame}>
          <path className="drawing-overlay__preview" d={profilesPath(preview.filter((outline) => outline.closed), frame.vt)} strokeWidth={2 * frame.ratio} data-testid="drawing-preview" />
          <path className="drawing-overlay__line" d={profilesPath(preview.filter((outline) => !outline.closed), frame.vt)} strokeWidth={2 * frame.ratio} />
        </DrawingOverlay>
      )}
    </>
  )
}
