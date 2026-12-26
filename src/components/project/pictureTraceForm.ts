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
  type TraceSettings,
  type TraceUse,
} from '../../import/trace/traceImage'
import type { dialogsEn } from '../../i18n/locales/en/dialogs'
import type { MessageParams } from '../../i18n/catalog'
import { getStockBounds, type Point, type Stock } from '../../types/project'
import type { Units } from '../../utils/units'

export interface PictureTraceForm {
  use: TraceUse
  /** Percent, 1 to 99. */
  threshold: number
  smoothing: number
  invert: boolean
  smallest: string
  width: string
}

export const EMPTY_PICTURE_TRACE_FORM: PictureTraceForm = { use: 'carve', threshold: 50, smoothing: 2, invert: false, smallest: '0', width: '' }

const percent = (threshold: number): number => Math.min(99, Math.max(1, Math.round(threshold * 100)))

/** The picture's own best cutoff, at nine tenths of the largest size that fits the stock. */
export function defaultPictureTraceForm(image: HeightImage, stock: Stock, units: Units): PictureTraceForm {
  const bounds = getStockBounds(stock)
  const width = 0.9 * Math.min(bounds.maxX - bounds.minX, (bounds.maxY - bounds.minY) / heightImageLength(image, 1))
  const { threshold, invert } = suggestTrace(image)
  return {
    ...EMPTY_PICTURE_TRACE_FORM,
    threshold: percent(threshold),
    invert,
    smallest: units === 'inch' ? '0.04' : '1',
    width: String(Number(width.toFixed(units === 'inch' ? 2 : 1))),
  }
}

/** The other side of the same boundary: what was unmarked becomes marked. */
export function invertPictureTrace(form: PictureTraceForm, invert: boolean): PictureTraceForm {
  return invert === form.invert ? form : { ...form, invert, threshold: 100 - form.threshold }
}

export function parsePictureTraceForm(form: PictureTraceForm): TraceSettings {
  const number = (text: string): number => (text.trim() === '' ? Number.NaN : Number(text))
  return {
    threshold: form.threshold / 100,
    invert: form.invert,
    smoothing: form.smoothing,
    smallest: number(form.smallest),
    width: number(form.width),
  }
}

/** Where the picture's top left corner goes to centre it on the stock. */
export function pictureTraceOffset(image: HeightImage, width: number, stock: Stock): Point {
  const bounds = getStockBounds(stock)
  return {
    x: (bounds.minX + bounds.maxX - width) / 2,
    y: (bounds.minY + bounds.maxY - heightImageLength(image, width)) / 2,
  }
}

export function pictureTraceErrorMessage(
  result: Extract<TraceResult, { ok: false }>,
  t: (key: keyof typeof dialogsEn, params?: MessageParams) => string,
  languageTag: string,
): string {
  switch (result.reason) {
    case 'invalid-size':
      return t('dialogs.importGeometry.error.traceSize')
    case 'empty':
      return t('dialogs.importGeometry.error.traceEmpty')
    case 'too-many':
      return t('dialogs.importGeometry.error.traceTooMany', {
        count: result.count.toLocaleString(languageTag),
        limit: MAX_TRACED_SHAPES.toLocaleString(languageTag),
      })
  }
}
