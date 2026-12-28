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
import { ENVELOPE_PRESETS, envelopeMap, lineMap, mapProfile, moveCorner, moveHandle, presetEnvelope, sideEnds, type Envelope, type EnvelopePreset, type EnvelopeSide } from '../../sketch/distort'
import { useProjectStore } from '../../store/projectStore'
import { copyShapes } from '../../store/helpers/drawnShapes'
import { reshapeFeatures, undoTextReshape } from '../../store/helpers/outlineEdits'
import type { SketchProfile } from '../../types/project'
import { exportGeometryTolerance } from '../../utils/units'
import { CanvasWorkflowAction } from '../canvas/CanvasWorkflowAction'
import { CanvasWorkflowPanel } from '../canvas/CanvasWorkflowPanel'
import { profilesPath } from './canvasFrame'
import { ApplyActions, CheckField, NumberField } from './DrawingFields'
import { DragDot, DrawingOverlay } from './DrawingOverlay'
import { panelProps, type DrawingPanelProps } from './panelTypes'
import { distortSubject } from './toolSubject'

const SIDES: readonly EnvelopeSide[] = ['top', 'right', 'bottom', 'left']

/** The envelope's border as a profile, to draw it like any other. */
function envelopeOutline(envelope: Envelope): SketchProfile {
  const [tl, tr, br, bl] = envelope.corners
  const { top, right, bottom, left } = envelope.sides
  return {
    start: tl,
    closed: true,
    segments: [
      { type: 'bezier', control1: top[0], control2: top[1], to: tr },
      { type: 'bezier', control1: right[0], control2: right[1], to: br },
      { type: 'bezier', control1: bottom[1], control2: bottom[0], to: bl },
      { type: 'bezier', control1: left[1], control2: left[0], to: tl },
    ],
  }
}

export function DistortPanel({ project, sourceIds, frame, panel, onClose }: DrawingPanelProps) {
  const { t } = useI18n()
  const applyDrawingEdit = useProjectStore((state) => state.applyDrawingEdit)
  const [followLines, setFollowLines] = useState(false)
  const [preset, setPreset] = useState<EnvelopePreset>('arch')
  const [amount, setAmount] = useState(40)
  const [keep, setKeep] = useState(false)
  const [edited, setEdited] = useState<Envelope | null>(null)
  const subject = useMemo(() => distortSubject(project, sourceIds, followLines), [project, sourceIds, followLines])
  const envelope = useMemo(() => edited ?? (subject.box ? presetEnvelope(subject.box, preset, amount) : null), [edited, subject, preset, amount])
  const tolerance = exportGeometryTolerance(project.meta.units)
  const map = useMemo(() => {
    if (!subject.box || !envelope) return null
    if (!followLines) return envelopeMap(subject.box, envelope)
    return subject.lines.length > 0 ? lineMap(subject.box, subject.lines) : null
  }, [subject, envelope, followLines])
  // A long text is a lot to bend on every move; the preview may trail the handle.
  const previewMap = useDeferredValue(map)
  const preview = useMemo(() => (
    previewMap ? subject.outlines.map((outline) => mapProfile(outline, previewMap, tolerance)) : []
  ), [subject, previewMap, tolerance])

  function choose(next: EnvelopePreset, nextAmount: number) {
    setPreset(next)
    setAmount(nextAmount)
    setEdited(null)
  }

  function apply() {
    if (!map || !subject.box || !envelope) return
    const start = keep ? copyShapes(project, subject.ids) : { project, ids: subject.ids }
    const kept = followLines
      ? { kind: 'lines' as const, box: subject.box, lines: subject.lines, tolerance }
      : { kind: 'envelope' as const, box: subject.box, envelope, tolerance }
    const result = reshapeFeatures(start.project, start.ids, (profile) => mapProfile(profile, map, tolerance), kept)
    applyDrawingEdit(() => result.project, result.ids)
    onClose()
  }

  function straighten() {
    applyDrawingEdit((current) => undoTextReshape(current, subject.ids))
    onClose()
  }

  return (
    <>
      <CanvasWorkflowPanel title={t('drawing.distort.title')} {...panelProps(panel)} actions={<ApplyActions disabled={!map} onApply={apply} onClose={onClose} />}>
        <label className="canvas-workflow-panel__field">
          <span>{t('drawing.distort.mode')}</span>
          <select className="drawing-panel__select" value={followLines ? 'lines' : 'shape'} onChange={(event) => setFollowLines(event.currentTarget.value === 'lines')}>
            <option value="shape">{t('drawing.distort.modeShape')}</option>
            <option value="lines">{t('drawing.distort.modeLines')}</option>
          </select>
        </label>
        {followLines ? (
          <p className={map ? 'canvas-workflow-panel__hint' : 'canvas-workflow-panel__warning'} role={map ? undefined : 'alert'}>
            {t(map ? 'drawing.distort.linesHint' : 'drawing.distort.linesNeeded')}
          </p>
        ) : (
          <>
            <label className="canvas-workflow-panel__field">
              <span>{t('drawing.distort.preset')}</span>
              <select className="drawing-panel__select" value={preset} onChange={(event) => choose(event.currentTarget.value as EnvelopePreset, amount)}>
                {ENVELOPE_PRESETS.map((value) => <option key={value} value={value}>{t(`drawing.distort.preset.${value}`)}</option>)}
              </select>
            </label>
            <NumberField label={t('drawing.distort.amount')} value={amount} min={-100} max={100} onCommit={(value) => choose(preset, value)} />
            <input type="range" min={-100} max={100} value={amount} aria-label={t('drawing.distort.amount')} onChange={(event) => choose(preset, event.currentTarget.valueAsNumber)} />
            <p className={subject.box ? 'canvas-workflow-panel__hint' : 'canvas-workflow-panel__warning'}>{t(subject.box ? 'drawing.distort.hint' : 'drawing.nothing')}</p>
          </>
        )}
        <CheckField label={t('drawing.keepOriginals')} checked={keep} onChange={setKeep} />
        {subject.reshapedText && (
          <div className="drawing-panel__row">
            <CanvasWorkflowAction label={t('drawing.distort.undoText')} onClick={straighten} />
          </div>
        )}
      </CanvasWorkflowPanel>
      {frame && (
        <DrawingOverlay frame={frame}>
          <path className={preview.some((outline) => outline.closed) ? 'drawing-overlay__preview' : 'drawing-overlay__line'} d={profilesPath(preview, frame.vt)} strokeWidth={2 * frame.ratio} data-testid="drawing-preview" />
          {!followLines && envelope && (
            <>
              <path className="drawing-overlay__envelope" d={profilesPath([envelopeOutline(envelope)], frame.vt)} strokeWidth={frame.ratio} />
              {SIDES.flatMap((side) => envelope.sides[side].map((handle, index) => (
                <path key={`${side}${index}`} className="drawing-overlay__envelope" strokeWidth={frame.ratio} d={profilesPath([{ start: sideEnds(envelope, side)[index], segments: [{ type: 'line', to: handle }], closed: false }], frame.vt)} />
              )))}
              {envelope.corners.map((corner, index) => (
                <DragDot key={index} square frame={frame} point={corner} label={t('drawing.distort.corner', { number: index + 1 })} onDrag={(to) => setEdited(moveCorner(envelope, index, to))} />
              ))}
              {SIDES.flatMap((side, sideIndex) => envelope.sides[side].map((handle, index) => (
                <DragDot key={`${side}${index}`} frame={frame} point={handle} label={t('drawing.distort.handle', { number: sideIndex * 2 + index + 1 })} onDrag={(to) => setEdited(moveHandle(envelope, side, index as 0 | 1, to))} />
              )))}
            </>
          )}
        </DrawingOverlay>
      )}
    </>
  )
}
