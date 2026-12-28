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
import { useProjectStore } from '../../store/projectStore'
import { formatLength } from '../../utils/units'
import { CanvasWorkflowAction } from '../canvas/CanvasWorkflowAction'
import { CanvasWorkflowPanel } from '../canvas/CanvasWorkflowPanel'
import { CloseAction, NumberField, SelectField } from './DrawingFields'
import { panelProps, type DrawingPanelProps } from './panelTypes'
import { FIND_KINDS, findShapes, measureShapes, type FindKind } from './toolSubject'

const ANY = ''

/** Selects shapes by what they are, and tells the size of the selection. */
export function FindPanel({ project, panel, onClose }: DrawingPanelProps) {
  const { t } = useI18n()
  const { units } = project.meta
  const unit = units === 'inch' ? 'in' : 'mm'
  const selected = useProjectStore((state) => state.selection.selectedFeatureIds)
  const selectFeatures = useProjectStore((state) => state.selectFeatures)
  const [kind, setKind] = useState<FindKind>('closed')
  const [size, setSize] = useState(units === 'inch' ? 0.1 : 2)
  const [layerId, setLayerId] = useState(ANY)
  const found = useMemo(() => findShapes(project, kind, size, layerId || null), [project, kind, size, layerId])
  const measures = useMemo(() => measureShapes(project, selected), [project, selected])
  const length = (value: number) => `${formatLength(value, units, { maximumFractionDigits: 3 })} ${unit}`
  const layers = project.layers ?? []
  return (
    <CanvasWorkflowPanel title={t('drawing.find.title')} {...panelProps(panel)} actions={<CloseAction onClose={onClose} />}>
      <SelectField label={t('drawing.find.kind')} value={kind} options={FIND_KINDS.map((value) => ({ value, label: t(`drawing.find.kind.${value}`) }))} onChange={setKind} />
      {kind === 'small' && <NumberField label={`${t('drawing.find.size')} (${unit})`} value={size} min={0} onCommit={setSize} />}
      {layers.length > 0 && (
        <SelectField label={t('drawing.find.layer')} value={layerId} options={[{ value: ANY, label: t('drawing.find.anyLayer') }, ...layers.map((layer) => ({ value: layer.id, label: layer.name }))]} onChange={setLayerId} />
      )}
      <div className="drawing-panel__row">
        <CanvasWorkflowAction variant="confirm" label={t('drawing.find.select', { count: found.length })} disabled={found.length === 0} onClick={() => selectFeatures(found)} />
        <CanvasWorkflowAction label={t('drawing.find.add')} disabled={found.length === 0 || selected.length === 0} onClick={() => selectFeatures([...new Set([...selected, ...found])])} />
      </div>
      {measures
        ? (
          <dl className="drawing-panel__measures" data-testid="shape-measures">
            <dt>{t('drawing.find.dimensions')}</dt><dd>{`${length(measures.width)} × ${length(measures.height)}`}</dd>
            <dt>{t('drawing.find.length')}</dt><dd>{length(measures.length)}</dd>
            <dt>{t('drawing.find.area')}</dt><dd>{`${Number(measures.area.toFixed(units === 'inch' ? 4 : 2))} ${unit}²`}</dd>
          </dl>
        )
        : <p className="canvas-workflow-panel__hint">{t('drawing.find.hint')}</p>}
    </CanvasWorkflowPanel>
  )
}
