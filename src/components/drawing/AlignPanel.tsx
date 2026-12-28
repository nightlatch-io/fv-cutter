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
import { alignShapes, type AlignEdge, type AlignTo } from '../../store/helpers/drawnShapes'
import { useProjectStore } from '../../store/projectStore'
import { Icon } from '../Icon'
import { CanvasWorkflowAction } from '../canvas/CanvasWorkflowAction'
import { CanvasWorkflowPanel } from '../canvas/CanvasWorkflowPanel'
import { CheckField, CloseAction, PanelNote, SelectField } from './DrawingFields'
import { panelProps, type DrawingPanelProps } from './panelTypes'

const EDGES: readonly { edge: AlignEdge; icon: string }[] = [
  { edge: 'left', icon: 'align-left' }, { edge: 'center', icon: 'align-center-horizontal' }, { edge: 'right', icon: 'align-right' },
  { edge: 'top', icon: 'align-top' }, { edge: 'middle', icon: 'align-center-vertical' }, { edge: 'bottom', icon: 'align-bottom' },
]
const TARGETS: readonly AlignTo[] = ['material', 'last', 'selection']

export function AlignPanel({ sourceIds, panel, onClose }: DrawingPanelProps) {
  const { t } = useI18n()
  const applyDrawingEdit = useProjectStore((state) => state.applyDrawingEdit)
  const [to, setTo] = useState<AlignTo>('material')
  const [together, setTogether] = useState(true)
  const align = (...edges: AlignEdge[]) => applyDrawingEdit((current) => alignShapes(current, sourceIds, edges, to, together))
  const alone = to !== 'material' && sourceIds.length < 2
  return (
    <CanvasWorkflowPanel title={t('drawing.align.title')} {...panelProps(panel)} actions={<CloseAction onClose={onClose} />}>
      <SelectField label={t('drawing.align.to')} value={to} options={TARGETS.map((value) => ({ value, label: t(`drawing.align.to.${value}`) }))} onChange={setTo} />
      {to !== 'selection' && <CheckField label={t('drawing.align.together')} checked={together} onChange={setTogether} />}
      <div className="drawing-panel__row">
        {EDGES.map(({ edge, icon }) => (
          <button key={edge} type="button" className="drawing-panel__icon" disabled={alone} aria-label={t(`drawing.align.${edge}`)} title={t(`drawing.align.${edge}`)} onClick={() => align(edge)}>
            <Icon id={icon} size={18} />
          </button>
        ))}
      </div>
      <div className="drawing-panel__row">
        <CanvasWorkflowAction label={t('drawing.align.both')} disabled={alone} onClick={() => align('center', 'middle')} />
      </div>
      <PanelNote problem={alone ? t('drawing.align.needed') : null} />
    </CanvasWorkflowPanel>
  )
}
