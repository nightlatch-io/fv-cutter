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

import { useEffect, useMemo, useState } from 'react'
import { heightImageLength, type HeightImage } from '../../import/heightImage/heightImage'
import { MAX_SMOOTHING, traceImage, type TraceResult, type TraceUse } from '../../import/trace/traceImage'
import type { SketchProfile } from '../../types/project'
import type { Units } from '../../utils/units'
import { useI18n } from '../../i18n/i18nContext'
import { invertPictureTrace, parsePictureTraceForm, pictureTraceErrorMessage, type PictureTraceForm } from './pictureTraceForm'

interface PictureTraceSectionProps {
  image: HeightImage
  previewUrl: string
  form: PictureTraceForm
  units: Units
  onChange: (form: PictureTraceForm) => void
}

/** Long enough that dragging a slider over a large picture stays smooth. */
const PREVIEW_DELAY_MS = 120

const USES: ReadonlyArray<{ use: TraceUse; label: 'dialogs.importGeometry.traceCarve' | 'dialogs.importGeometry.traceCutout' | 'dialogs.importGeometry.traceLines'; note: 'dialogs.importGeometry.traceCarveNote' | 'dialogs.importGeometry.traceCutoutNote' | 'dialogs.importGeometry.traceLinesNote' }> = [
  { use: 'carve', label: 'dialogs.importGeometry.traceCarve', note: 'dialogs.importGeometry.traceCarveNote' },
  { use: 'cutout', label: 'dialogs.importGeometry.traceCutout', note: 'dialogs.importGeometry.traceCutoutNote' },
  { use: 'lines', label: 'dialogs.importGeometry.traceLines', note: 'dialogs.importGeometry.traceLinesNote' },
]

/** Traced profiles hold only lines and beziers. */
function pathData({ start, segments }: SketchProfile): string {
  const parts = segments.map((segment) => (segment.type === 'bezier'
    ? `C${segment.control1.x} ${segment.control1.y} ${segment.control2.x} ${segment.control2.y} ${segment.to.x} ${segment.to.y}`
    : `L${segment.to.x} ${segment.to.y}`))
  return `M${start.x} ${start.y}${parts.join('')}Z`
}

/** Settings and live preview for a PNG or JPG traced into outlines. */
export function PictureTraceSection({ image, previewUrl, form, units, onChange }: PictureTraceSectionProps) {
  const { t, languageTag } = useI18n()
  const unit = units === 'inch' ? 'in' : 'mm'
  const [traced, setTraced] = useState<{ result: TraceResult; width: number } | null>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const settings = parsePictureTraceForm(form)
      setTraced({ result: traceImage(image, settings), width: settings.width })
    }, PREVIEW_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [image, form])

  const outlines = traced?.result.ok ? traced.result.outlines : null
  const path = useMemo(() => outlines?.map(({ profile }) => pathData(profile)).join('') ?? '', [outlines])
  const nodes = outlines?.reduce((sum, { profile }) => sum + profile.segments.length, 0) ?? 0
  const width = traced && traced.width > 0 ? traced.width : 1
  const length = heightImageLength(image, width)
  const format = (value: number) => value.toLocaleString(languageTag, { maximumFractionDigits: units === 'inch' ? 2 : 1 })
  const chosen = USES.find(({ use }) => use === form.use) ?? USES[0]

  return (
    <>
      <div className="picture-trace">
        <svg
          className="picture-trace__preview"
          viewBox={`0 0 ${width} ${length}`}
          role="img"
          aria-label={t('dialogs.importGeometry.tracePreviewAlt')}
          data-testid="trace-preview"
        >
          <image className="picture-trace__picture" href={previewUrl} width={width} height={length} preserveAspectRatio="none" />
          <path className={`picture-trace__outline${form.use === 'lines' ? '' : ' picture-trace__outline--filled'}`} d={path} />
        </svg>
      </div>
      <div className="import-dialog__field-note" data-testid="trace-summary" aria-live="polite">
        {traced && !traced.result.ok
          ? pictureTraceErrorMessage(traced.result, t, languageTag)
          : t('dialogs.importGeometry.traceSummary', {
            shapes: format(outlines?.length ?? 0), nodes: format(nodes), width: format(width), length: format(length), unit,
          })}
      </div>
      <label className="import-dialog__info-row">
        <span>{t('dialogs.importGeometry.traceUse')}</span>
        <select value={form.use} onChange={(event) => onChange({ ...form, use: event.target.value as TraceUse })} data-testid="trace-use">
          {USES.map(({ use, label }) => <option key={use} value={use}>{t(label)}</option>)}
        </select>
      </label>
      <div className="import-dialog__field-note">{t(chosen.note)}</div>
      <label className="import-dialog__info-row">
        <span>{t('dialogs.importGeometry.traceThreshold')}</span>
        <input
          type="range"
          min="1"
          max="99"
          value={form.threshold}
          onChange={(event) => onChange({ ...form, threshold: Number(event.target.value) })}
          data-testid="trace-threshold"
        />
      </label>
      <label className="import-dialog__info-row">
        <span>{t('dialogs.importGeometry.traceSmoothing')}</span>
        <input
          type="range"
          min="0"
          max={MAX_SMOOTHING}
          value={form.smoothing}
          onChange={(event) => onChange({ ...form, smoothing: Number(event.target.value) })}
          data-testid="trace-smoothing"
        />
      </label>
      <label className="import-dialog__toggle-row">
        <span className="import-dialog__toggle-label">{t('dialogs.importGeometry.traceInvert')}</span>
        <input
          className="import-dialog__toggle-input"
          type="checkbox"
          checked={form.invert}
          onChange={(event) => onChange(invertPictureTrace(form, event.target.checked))}
        />
      </label>
      <label className="import-dialog__info-row">
        <span>{t('dialogs.importGeometry.traceSmallest', { unit })}</span>
        <input
          type="number"
          min="0"
          step={units === 'inch' ? '0.01' : '0.5'}
          value={form.smallest}
          onChange={(event) => onChange({ ...form, smallest: event.target.value })}
          data-testid="trace-smallest"
        />
      </label>
      <label className="import-dialog__info-row">
        <span>{t('dialogs.importGeometry.imageWidth', { unit })}</span>
        <input
          type="number"
          min="0"
          step={units === 'inch' ? '0.1' : '1'}
          value={form.width}
          onChange={(event) => onChange({ ...form, width: event.target.value })}
          data-testid="trace-width"
        />
      </label>
    </>
  )
}
