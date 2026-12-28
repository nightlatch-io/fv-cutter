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

import { useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { heightImageLength, type HeightImage } from '../../import/heightImage/heightImage'
import { openPictureTracer, type PictureTracer } from '../../import/trace/traceClient'
import { MAX_COLORS, MIN_COLORS, type PaletteColor } from '../../import/trace/traceColors'
import { MAX_CORNERS, MAX_SMOOTHING, type TraceUse } from '../../import/trace/traceImage'
import {
  MAX_CONTRAST,
  cropPicture,
  type CropArea,
  type PictureTraceResult,
  type PictureTraceSettings,
  type TraceMode,
} from '../../import/trace/tracePicture'
import type { SketchProfile, Stock } from '../../types/project'
import type { Units } from '../../utils/units'
import { useI18n } from '../../i18n/i18nContext'
import {
  changeColorCount,
  changeContrast,
  changeCrop,
  changeSoft,
  changeTraceMode,
  invertPictureTrace,
  joinColor,
  parsePictureTraceForm,
  pictureTraceErrorMessage,
  skippedColors,
  toggleColor,
  type PictureTraceForm,
} from './pictureTraceForm'

interface PictureTraceSectionProps {
  image: HeightImage
  previewUrl: string
  form: PictureTraceForm
  stock: Stock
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

const MODES: ReadonlyArray<{ mode: TraceMode; label: 'dialogs.importGeometry.traceShapes' | 'dialogs.importGeometry.traceCenterlines' | 'dialogs.importGeometry.traceColors' }> = [
  { mode: 'shapes', label: 'dialogs.importGeometry.traceShapes' },
  { mode: 'centerlines', label: 'dialogs.importGeometry.traceCenterlines' },
  { mode: 'colors', label: 'dialogs.importGeometry.traceColors' },
]

/** A drag shorter than this part of the picture is a click. */
const LEAST_CROP = 0.02

/** Traced profiles hold only lines and beziers. */
function pathData({ start, segments, closed }: SketchProfile): string {
  const parts = segments.map((segment) => (segment.type === 'bezier'
    ? `C${segment.control1.x} ${segment.control1.y} ${segment.control2.x} ${segment.control2.y} ${segment.to.x} ${segment.to.y}`
    : `L${segment.to.x} ${segment.to.y}`))
  return `M${start.x} ${start.y}${parts.join('')}${closed ? 'Z' : ''}`
}

/** Settings and live preview for a picture traced into cutting lines. */
export function PictureTraceSection({ image, previewUrl, form, stock, units, onChange }: PictureTraceSectionProps) {
  const { t, languageTag } = useI18n()
  const unit = units === 'inch' ? 'in' : 'mm'
  const [traced, setTraced] = useState<{ result: PictureTraceResult; settings: PictureTraceSettings } | null>(null)
  const tracer = useRef<PictureTracer | null>(null)
  const [drag, setDrag] = useState<{ from: { x: number; y: number }; to: { x: number; y: number } } | null>(null)

  useEffect(() => {
    const opened = openPictureTracer(image, (result, settings) => setTraced({ result, settings }))
    tracer.current = opened
    return () => {
      opened.close()
      tracer.current = null
    }
  }, [image])

  const settings = useMemo(() => parsePictureTraceForm(form), [form])
  useEffect(() => {
    const timer = window.setTimeout(() => tracer.current?.trace(settings), PREVIEW_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [image, settings])

  const outlines = traced?.result.ok ? traced.result.outlines : null
  const paths = useMemo(() => {
    const byColor = new Map<string | undefined, string>()
    for (const { profile, color } of outlines ?? []) byColor.set(color, (byColor.get(color) ?? '') + pathData(profile))
    return [...byColor]
  }, [outlines])
  const nodes = outlines?.reduce((sum, { profile }) => sum + profile.segments.length, 0) ?? 0
  // The picture shows as it was traced, so its outlines always lie on it.
  const mode = traced?.settings.mode ?? form.mode
  const crop = traced ? traced.settings.crop : form.crop
  const width = traced && traced.settings.width > 0 ? traced.settings.width : 1
  const cropped = useMemo(() => cropPicture(image, crop), [image, crop])
  const length = heightImageLength(cropped, width)
  const shown = crop ?? { x: 0, y: 0, width: 1, height: 1 }
  const palette: readonly PaletteColor[] = form.mode === 'colors' ? traced?.result.palette ?? [] : []
  const skipped = skippedColors(form, palette)

  /** Where the pointer is, as a fraction of the picture shown. */
  function pointerAt(event: PointerEvent<SVGSVGElement>): { x: number; y: number } | null {
    const matrix = event.currentTarget.getScreenCTM()
    if (!matrix) return null
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
    return { x: Math.min(1, Math.max(0, x / width)), y: Math.min(1, Math.max(0, y / length)) }
  }
  const dragged: CropArea | null = drag && {
    x: Math.min(drag.from.x, drag.to.x),
    y: Math.min(drag.from.y, drag.to.y),
    width: Math.abs(drag.to.x - drag.from.x),
    height: Math.abs(drag.to.y - drag.from.y),
  }
  function finishDrag(): void {
    setDrag(null)
    // While a crop is still being traced the picture shown is not the form's yet.
    if (dragged && dragged.width > LEAST_CROP && dragged.height > LEAST_CROP && crop === form.crop) {
      onChange(changeCrop(image, form, dragged, stock, units))
    }
  }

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
          onPointerDown={(event) => {
            const at = event.button === 0 ? pointerAt(event) : null
            if (!at) return
            event.currentTarget.setPointerCapture(event.pointerId)
            setDrag({ from: at, to: at })
          }}
          onPointerMove={(event) => {
            const at = drag && pointerAt(event)
            if (at) setDrag({ ...drag, to: at })
          }}
          onPointerUp={finishDrag}
          onPointerCancel={() => setDrag(null)}
        >
          <svg width={width} height={length}>
            <image
              className="picture-trace__picture"
              href={previewUrl}
              x={(-shown.x / shown.width) * width}
              y={(-shown.y / shown.height) * length}
              width={width / shown.width}
              height={length / shown.height}
              preserveAspectRatio="none"
            />
          </svg>
          {paths.map(([color, path]) => (
            <path
              key={color ?? 'all'}
              className={`picture-trace__outline${mode === 'centerlines' || form.use === 'lines' ? '' : ' picture-trace__outline--filled'}`}
              style={color && form.use !== 'lines' ? { fill: color } : undefined}
              d={path}
            />
          ))}
          {dragged ? (
            <rect
              className="picture-trace__crop"
              x={dragged.x * width}
              y={dragged.y * length}
              width={dragged.width * width}
              height={dragged.height * length}
            />
          ) : null}
        </svg>
      </div>
      <div className="picture-trace__crop-row">
        <span className="import-dialog__field-note">{t('dialogs.importGeometry.traceCropNote')}</span>
        {form.crop ? (
          <button
            className="btn-secondary"
            type="button"
            onClick={() => onChange(changeCrop(image, form, null, stock, units))}
            data-testid="trace-uncrop"
          >
            {t('dialogs.importGeometry.traceUncrop')}
          </button>
        ) : null}
      </div>
      <div className="import-dialog__field-note" data-testid="trace-summary" aria-live="polite">
        {traced?.settings !== settings
          ? t('dialogs.importGeometry.traceWorking')
          : !traced.result.ok
          ? pictureTraceErrorMessage(traced.result, t, languageTag, mode)
          : t(mode === 'centerlines' ? 'dialogs.importGeometry.traceLinesSummary' : 'dialogs.importGeometry.traceSummary', {
            shapes: format(outlines?.length ?? 0), nodes: format(nodes), width: format(width), length: format(length), unit,
          })}
      </div>
      <label className="import-dialog__info-row">
        <span>{t('dialogs.importGeometry.traceMode')}</span>
        <select value={form.mode} onChange={(event) => onChange(changeTraceMode(image, form, event.target.value as TraceMode))} data-testid="trace-mode">
          {MODES.map(({ mode: value, label }) => <option key={value} value={value}>{t(label)}</option>)}
        </select>
      </label>
      {form.mode === 'centerlines' ? (
        <>
          <div className="import-dialog__field-note">{t('dialogs.importGeometry.traceCenterlinesNote')}</div>
          <label className="import-dialog__toggle-row">
            <span className="import-dialog__toggle-label">{t('dialogs.importGeometry.traceSoft')}</span>
            <input
              className="import-dialog__toggle-input"
              type="checkbox"
              checked={form.soft}
              onChange={(event) => onChange(changeSoft(image, form, event.target.checked))}
              data-testid="trace-soft"
            />
          </label>
        </>
      ) : (
        <>
          <label className="import-dialog__info-row">
            <span>{t('dialogs.importGeometry.traceUse')}</span>
            <select value={form.use} onChange={(event) => onChange({ ...form, use: event.target.value as TraceUse })} data-testid="trace-use">
              {USES.map(({ use, label }) => <option key={use} value={use}>{t(label)}</option>)}
            </select>
          </label>
          <div className="import-dialog__field-note">{t(chosen.note)}</div>
        </>
      )}
      {form.mode === 'colors' ? (
        <>
          <label className="import-dialog__info-row">
            <span>{t('dialogs.importGeometry.traceColorCount')}</span>
            <input
              type="range"
              min={MIN_COLORS}
              max={MAX_COLORS}
              value={form.colors ?? Math.max(MIN_COLORS, palette.length)}
              onChange={(event) => onChange(changeColorCount(form, Number(event.target.value)))}
              data-testid="trace-color-count"
            />
          </label>
          <div className="import-dialog__field-note">{t('dialogs.importGeometry.traceColorsNote')}</div>
          <div className="picture-trace__colors" role="group" aria-label={t('dialogs.importGeometry.traceColorsLabel')}>
            {palette.map(({ color }) => (
              <div className="import-dialog__info-row picture-trace__color-row" key={color}>
                <label className="picture-trace__color">
                  <input
                    type="checkbox"
                    checked={!skipped.includes(form.joined[color] ?? color)}
                    disabled={form.joined[color] !== undefined}
                    onChange={() => onChange(toggleColor(form, palette, color))}
                  />
                  <span className="picture-trace__swatch" style={{ background: color }} />
                  {color}
                </label>
                <select
                  value={form.joined[color] ?? ''}
                  onChange={(event) => onChange(joinColor(form, color, event.target.value || null))}
                  aria-label={t('dialogs.importGeometry.traceJoin', { color })}
                  data-testid={`trace-join-${color.slice(1)}`}
                >
                  <option value="">{t('dialogs.importGeometry.traceJoinNone')}</option>
                  {palette.filter((other) => other.color !== color && !form.joined[other.color]).map((other) => (
                    <option key={other.color} value={other.color}>{t('dialogs.importGeometry.traceJoinWith', { color: other.color })}</option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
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
            <span>{t('dialogs.importGeometry.traceContrast')}</span>
            <input
              type="range"
              min="0"
              max={MAX_CONTRAST}
              value={form.contrast}
              onChange={(event) => onChange(changeContrast(image, form, Number(event.target.value)))}
              data-testid="trace-contrast"
            />
          </label>
          <div className="import-dialog__field-note">{t('dialogs.importGeometry.traceContrastNote')}</div>
        </>
      )}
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
      <label className="import-dialog__info-row">
        <span>{t('dialogs.importGeometry.traceCorners')}</span>
        <input
          type="range"
          min="0"
          max={MAX_CORNERS}
          value={form.corners}
          onChange={(event) => onChange({ ...form, corners: Number(event.target.value) })}
          data-testid="trace-corners"
        />
      </label>
      {form.mode === 'colors' ? null : (
        <label className="import-dialog__toggle-row">
          <span className="import-dialog__toggle-label">{t('dialogs.importGeometry.traceInvert')}</span>
          <input
            className="import-dialog__toggle-input"
            type="checkbox"
            checked={form.invert}
            onChange={(event) => onChange(invertPictureTrace(form, event.target.checked))}
          />
        </label>
      )}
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
