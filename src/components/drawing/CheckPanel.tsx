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
import { checkOutlines, repairOutlines, type OutlineIssue } from '../../sketch/outlineCheck'
import { INCH_SCALE } from '../../sketch/outlineArea'
import { applyOutlineRepair } from '../../store/helpers/outlineEdits'
import { useProjectStore } from '../../store/projectStore'
import { exportGeometryTolerance, formatLength } from '../../utils/units'
import { CanvasWorkflowAction } from '../canvas/CanvasWorkflowAction'
import { CanvasWorkflowPanel } from '../canvas/CanvasWorkflowPanel'
import { worldToCanvas } from '../canvas/viewTransform'
import { CheckField, CloseAction, NumberField } from './DrawingFields'
import { DrawingOverlay } from './DrawingOverlay'
import { panelProps, type DrawingPanelProps } from './panelTypes'
import { checkSubject } from './toolSubject'

const LISTED = 50

export function CheckPanel({ project, sourceIds, frame, panel, onClose }: DrawingPanelProps) {
  const { t } = useI18n()
  const { units } = project.meta
  const applyDrawingEdit = useProjectStore((state) => state.applyDrawingEdit)
  const selectFeatures = useProjectStore((state) => state.selectFeatures)
  const [maxGap, setMaxGap] = useState(units === 'inch' ? 0.02 : 0.5)
  const [overlaps, setOverlaps] = useState(false)
  // Checking a large drawing takes a moment; let edits show first.
  const checked = useDeferredValue(project)
  const settings = useMemo(() => ({ maxGap, tolerance: exportGeometryTolerance(units), scale: units === 'inch' ? INCH_SCALE : 1, overlaps }), [maxGap, units, overlaps])
  const outlines = useMemo(() => checkSubject(checked, sourceIds), [checked, sourceIds])
  const issues = useMemo(() => checkOutlines(outlines, settings), [outlines, settings])
  const names = useMemo(() => new Map(checked.features.map((feature) => [feature.id, feature.name])), [checked])
  const fixable = issues.filter((issue) => issue.fixable)

  const text = (issue: OutlineIssue) => t(`drawing.check.issue.${issue.kind}`, {
    name: [...new Set(issue.ids)].map((id) => names.get(id) ?? '').join(', '),
    size: `${formatLength(issue.size ?? 0, units)} ${units === 'inch' ? 'in' : 'mm'}`,
  })

  return (
    <>
      <CanvasWorkflowPanel
        title={t('drawing.check.title')}
        step={t(sourceIds.length > 0 ? 'drawing.check.scopeSelection' : 'drawing.check.scopeAll')}
        {...panelProps(panel)}
        actions={<CloseAction onClose={onClose} />}
      >
        <NumberField label={`${t('drawing.check.gap')} (${units === 'inch' ? 'in' : 'mm'})`} value={maxGap} min={0} onCommit={setMaxGap} />
        <CheckField label={t('drawing.check.overlaps')} checked={overlaps} onChange={setOverlaps} />
        {issues.length === 0
          ? <p className="canvas-workflow-panel__summary" role="status">{t('drawing.check.clean')}</p>
          : (
            <ul className="drawing-panel__issues">
              {issues.slice(0, LISTED).map((issue, index) => (
                <li key={index}>
                  <button type="button" onClick={() => selectFeatures([...new Set(issue.ids)])}>{text(issue)}</button>
                </li>
              ))}
              {issues.length > LISTED && <li>{t('drawing.check.more', { count: issues.length - LISTED })}</li>}
            </ul>
          )}
        {fixable.length > 0 && (
          <div className="drawing-panel__row">
            <CanvasWorkflowAction
              variant="confirm"
              label={t('drawing.check.repair', { count: fixable.length })}
              disabled={checked !== project}
              onClick={() => applyDrawingEdit((current) => applyOutlineRepair(current, repairOutlines(outlines, issues, settings)))}
            />
          </div>
        )}
        {issues.length > fixable.length && <p className="canvas-workflow-panel__hint">{t('drawing.check.manual')}</p>}
      </CanvasWorkflowPanel>
      {frame && issues.length > 0 && (
        <DrawingOverlay frame={frame}>
          {issues.map((issue, index) => {
            const { cx, cy } = worldToCanvas(issue.at, frame.vt)
            return <circle key={index} className={`drawing-overlay__issue ${issue.fixable ? '' : 'drawing-overlay__issue--manual'}`} cx={cx} cy={cy} r={9 * frame.ratio} strokeWidth={2 * frame.ratio} />
          })}
        </DrawingOverlay>
      )}
    </>
  )
}
