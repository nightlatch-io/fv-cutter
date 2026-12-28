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

/** The tracing settings as set in the Import geometry dialog. */

import type { HeightImage } from '../../import/heightImage/heightImage'
import { heightImageLength } from '../../import/heightImage/heightImage'
import {
  MAX_TRACED_SHAPES,
  suggestTrace,
  type TraceResult,
  type TraceUse,
} from '../../import/trace/traceImage'
import type { PaletteColor } from '../../import/trace/traceColors'
import { cropPicture, suggestCutoff, type CropArea, type PictureTraceSettings, type TraceMode } from '../../import/trace/tracePicture'
import type { dialogsEn } from '../../i18n/locales/en/dialogs'
import type { MessageParams } from '../../i18n/catalog'
import { getStockBounds, type Point, type Stock } from '../../types/project'
import type { Units } from '../../utils/units'

export interface PictureTraceForm {
  mode: TraceMode
  use: TraceUse
  /** Percent, 1 to 99. */
  threshold: number
  smoothing: number
  corners: number
  /** Lines drawn in blurred or faint strokes. */
  soft: boolean
  invert: boolean
  smallest: string
  width: string
  contrast: number
  crop: CropArea | null
  /** Null is as many as the picture seems to have. */
  colors: number | null
  /** Null leaves out only the background. */
  skipped: readonly string[] | null
  joined: Readonly<Record<string, string>>
}

export const EMPTY_PICTURE_TRACE_FORM: PictureTraceForm = {
  mode: 'shapes', use: 'carve', threshold: 50, smoothing: 2, corners: 5, soft: false, invert: false, smallest: '0', width: '',
  contrast: 0, crop: null, colors: null, skipped: null, joined: {},
}

const percent = (threshold: number): number => Math.min(99, Math.max(1, Math.round(threshold * 100)))

/** Nine tenths of the largest width that fits the stock. */
function fittingWidth(image: Pick<HeightImage, 'width' | 'height'>, stock: Stock, units: Units): string {
  const bounds = getStockBounds(stock)
  const width = 0.9 * Math.min(bounds.maxX - bounds.minX, (bounds.maxY - bounds.minY) / heightImageLength(image, 1))
  return String(Number(width.toFixed(units === 'inch' ? 2 : 1)))
}

/** The picture's own best cutoff, at a size that fits the stock. */
export function defaultPictureTraceForm(image: HeightImage, stock: Stock, units: Units): PictureTraceForm {
  const { threshold, invert } = suggestTrace(image)
  return {
    ...EMPTY_PICTURE_TRACE_FORM,
    threshold: percent(threshold),
    invert,
    smallest: units === 'inch' ? '0.04' : '1',
    width: fittingWidth(image, stock, units),
  }
}

/**
 * Drawings are mostly photographed on paper that is lighter on one side, so
 * strokes start with some contrast. Large solid shapes would be hollowed by it.
 */
const STROKE_CONTRAST = 5

export function changeTraceMode(image: HeightImage, form: PictureTraceForm, mode: TraceMode): PictureTraceForm {
  if (mode === 'colors') return { ...form, mode }
  return changeContrast(image, { ...form, mode }, mode === 'centerlines' ? STROKE_CONTRAST : 0)
}

/** `area` is part of what the form shows now; null brings the whole picture back. */
export function changeCrop(image: HeightImage, form: PictureTraceForm, area: CropArea | null, stock: Stock, units: Units): PictureTraceForm {
  const shown = form.crop ?? { x: 0, y: 0, width: 1, height: 1 }
  const crop = area && {
    x: shown.x + area.x * shown.width,
    y: shown.y + area.y * shown.height,
    width: area.width * shown.width,
    height: area.height * shown.height,
  }
  return { ...form, crop, skipped: null, joined: {}, width: fittingWidth(cropPicture(image, crop), stock, units) }
}

/** Contrast changes every level, so the cutoff is looked for again. */
export function changeContrast(image: HeightImage, form: PictureTraceForm, contrast: number): PictureTraceForm {
  return findCutoff(image, { ...form, contrast })
}

export function changeSoft(image: HeightImage, form: PictureTraceForm, soft: boolean): PictureTraceForm {
  return findCutoff(image, { ...form, soft })
}

function findCutoff(image: HeightImage, form: PictureTraceForm): PictureTraceForm {
  const { mode, crop, contrast, invert } = form
  return { ...form, threshold: percent(suggestCutoff(image, { crop, contrast, invert, soft: mode === 'centerlines' && form.soft })) }
}

/** Another number of colors gives other colors, so a choice among the old ones ends. */
export function changeColorCount(form: PictureTraceForm, colors: number): PictureTraceForm {
  return { ...form, colors, skipped: null, joined: {} }
}

export function skippedColors(form: PictureTraceForm, palette: readonly PaletteColor[]): readonly string[] {
  return form.skipped ?? palette.filter(({ background }) => background).map(({ color }) => color)
}

export function toggleColor(form: PictureTraceForm, palette: readonly PaletteColor[], color: string): PictureTraceForm {
  const skipped = skippedColors(form, palette)
  return { ...form, skipped: skipped.includes(color) ? skipped.filter((other) => other !== color) : [...skipped, color] }
}

/** Has a color traced as part of another one, or on its own again. Whatever had joined it moves along. */
export function joinColor(form: PictureTraceForm, color: string, into: string | null): PictureTraceForm {
  const joined = Object.fromEntries(Object.entries(form.joined).filter(([from]) => from !== color))
  if (into !== null) {
    for (const from of Object.keys(joined)) if (joined[from] === color) joined[from] = into
    joined[color] = into
  }
  return { ...form, joined }
}

/** The other side of the same boundary: what was unmarked becomes marked. */
export function invertPictureTrace(form: PictureTraceForm, invert: boolean): PictureTraceForm {
  return invert === form.invert ? form : { ...form, invert, threshold: 100 - form.threshold }
}

export function parsePictureTraceForm(form: PictureTraceForm): PictureTraceSettings {
  const number = (text: string): number => (text.trim() === '' ? Number.NaN : Number(text))
  return {
    mode: form.mode,
    contrast: form.contrast,
    crop: form.crop,
    colors: form.colors,
    skipped: form.skipped,
    joined: form.joined,
    corners: form.corners,
    soft: form.soft,
    threshold: form.threshold / 100,
    invert: form.invert,
    smoothing: form.smoothing,
    smallest: number(form.smallest),
    width: number(form.width),
  }
}

/** Where the top left corner of what is traced goes to centre it on the stock. */
export function pictureTraceOffset(image: HeightImage, { crop, width }: Pick<PictureTraceSettings, 'crop' | 'width'>, stock: Stock): Point {
  const bounds = getStockBounds(stock)
  return {
    x: (bounds.minX + bounds.maxX - width) / 2,
    y: (bounds.minY + bounds.maxY - heightImageLength(cropPicture(image, crop), width)) / 2,
  }
}

export function pictureTraceErrorMessage(
  result: Extract<TraceResult, { ok: false }>,
  t: (key: keyof typeof dialogsEn, params?: MessageParams) => string,
  languageTag: string,
  mode: TraceMode,
): string {
  switch (result.reason) {
    case 'invalid-size':
      return t('dialogs.importGeometry.error.traceSize')
    case 'empty':
      return t(mode === 'colors' ? 'dialogs.importGeometry.error.traceEmptyColors' : 'dialogs.importGeometry.error.traceEmpty')
    case 'too-many':
      return t('dialogs.importGeometry.error.traceTooMany', {
        count: result.count.toLocaleString(languageTag),
        limit: MAX_TRACED_SHAPES.toLocaleString(languageTag),
      })
  }
}
