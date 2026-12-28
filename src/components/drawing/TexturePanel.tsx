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

import { useDeferredValue, useMemo, useState } from 'react'
import { useI18n } from '../../i18n/i18nContext'
import { textureLines, textureTooFine } from '../../sketch/lineTexture'
import { insertShapes } from '../../store/helpers/drawnShapes'
import { useProjectStore } from '../../store/projectStore'
import { CanvasWorkflowPanel } from '../canvas/CanvasWorkflowPanel'
import { profilesPath } from './canvasFrame'
import { ApplyActions, NumberField, PanelNote } from './DrawingFields'
import { DrawingOverlay } from './DrawingOverlay'
import { panelProps, type DrawingPanelProps } from './panelTypes'
import { drawingScale, outlineSubject } from './toolSubject'

export function TexturePanel({ project, sourceIds, frame, panel, onClose }: DrawingPanelProps) {
  const { t } = useI18n()
  const { units } = project.meta
  const unit = units === 'inch' ? 'in' : 'mm'
  const applyDrawingEdit = useProjectStore((state) => state.applyDrawingEdit)
  const [settings, setSettings] = useState(() => {
    const scale = drawingScale(project)
    const round = (value: number) => Number((value * scale).toPrecision(2))
    return { spacing: round(5), waveLength: round(25), swing: round(2), angle: 0, variation: 30 }
  })
  const set = (key: keyof typeof settings) => (value: number) => setSettings((current) => ({ ...current, [key]: value }))
  const shown = useDeferredValue(settings)
  const outlines = useMemo(() => outlineSubject(project, sourceIds).filter((outline) => outline.closed), [project, sourceIds])
  const lines = useMemo(() => textureLines(outlines, shown, drawingScale(project)), [outlines, shown, project])
  const problem = outlines.length === 0 ? t('drawing.texture.needed') : textureTooFine(outlines, shown) ? t('drawing.texture.tooFine') : null

  function apply() {
    const name = t('drawing.texture.name')
    const added = insertShapes(project, lines.map((profile, index) => ({ profile, name: `${name} ${index + 1}`, operation: 'line' as const })), name)
    applyDrawingEdit(() => added.project, added.ids)
    onClose()
  }

  return (
    <>
      <CanvasWorkflowPanel title={t('drawing.texture.title')} {...panelProps(panel)} actions={<ApplyActions disabled={lines.length === 0 || shown !== settings} onApply={apply} onClose={onClose} />}>
        <NumberField label={`${t('drawing.texture.spacing')} (${unit})`} value={settings.spacing} min={0.0001} onCommit={set('spacing')} />
        <NumberField label={`${t('drawing.texture.waveLength')} (${unit})`} value={settings.waveLength} min={0.0001} onCommit={set('waveLength')} />
        <NumberField label={`${t('drawing.texture.swing')} (${unit})`} value={settings.swing} min={0} onCommit={set('swing')} />
        <NumberField label={t('drawing.texture.angle')} value={settings.angle} min={-180} max={180} onCommit={set('angle')} />
        <NumberField label={t('drawing.texture.variation')} value={settings.variation} min={0} max={100} onCommit={set('variation')} />
        <PanelNote problem={problem}>{t('drawing.texture.hint', { count: lines.length })}</PanelNote>
      </CanvasWorkflowPanel>
      {frame && (
        <DrawingOverlay frame={frame}>
          <path className="drawing-overlay__line" d={profilesPath(lines, frame.vt)} strokeWidth={frame.ratio} data-testid="drawing-preview" />
        </DrawingOverlay>
      )}
    </>
  )
}
