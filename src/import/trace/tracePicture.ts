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

/** Every way of tracing a picture, after its crop and contrast. */

import { inkRidges, ridgeCutoff } from './inkRidges'
import { traceCenterlines, type CenterlineSettings } from './traceCenterlines'
import { traceColors, type ColorTraceSettings, type PaletteColor } from './traceColors'
import { bestCutoff, markLevels, traceImage, type TraceImage, type TraceResult } from './traceImage'

/** Outlines round the marked areas, one line along each drawn stroke, or outlines color by color. */
export type TraceMode = 'shapes' | 'centerlines' | 'colors'

/** Part of a picture, as fractions of its size from the top left. */
export interface CropArea {
  x: number
  y: number
  width: number
  height: number
}

export const MAX_CONTRAST = 10

export interface PictureTraceSettings extends CenterlineSettings, ColorTraceSettings {
  mode: TraceMode
  /** 0 to `MAX_CONTRAST`. Not used when tracing by color. */
  contrast: number
  crop: CropArea | null
}

export type PictureTraceResult = TraceResult & { palette?: PaletteColor[] }

/** The cropped part as a picture of its own. */
export function cropPicture<T extends TraceImage>(image: T, crop: CropArea | null): T {
  if (!crop) return image
  const span = (start: number, size: number, count: number): [number, number] => {
    const from = Math.min(count - 2, Math.max(0, Math.round(start * count)))
    return [from, Math.min(count, Math.max(from + 2, Math.round((start + size) * count)))]
  }
  const [left, right] = span(crop.x, crop.width, image.cols)
  const [top, bottom] = span(crop.y, crop.height, image.rows)
  const [cols, rows] = [right - left, bottom - top]
  const cut = <A extends Float32Array | Uint8Array>(source: A, out: A, channels: number): A => {
    for (let y = 0; y < rows; y += 1) {
      const from = ((top + y) * image.cols + left) * channels
      out.set(source.subarray(from, from + cols * channels), y * cols * channels)
    }
    return out
  }
  return {
    ...image,
    cols,
    rows,
    width: (image.width * cols) / image.cols,
    height: (image.height * rows) / image.rows,
    gray: cut(image.gray, new Float32Array(cols * rows), 1),
    alpha: image.alpha && cut(image.alpha, new Float32Array(cols * rows), 1),
    rgb: image.rgb && cut(image.rgb, new Uint8Array(cols * rows * 3), 3),
  }
}

/** Blocks along the longer side when looking for the paper's own shade. */
const BLOCKS = 24

/**
 * Takes the paper's shade out of the picture and strengthens what is drawn on
 * it. The shade is read from the least marked part around every place, so a
 * shadow across the page goes and a faint line in it stays.
 */
export function raiseContrast(image: TraceImage, contrast: number, invert: boolean): TraceImage {
  const strength = Math.min(1, Math.max(0, contrast / MAX_CONTRAST))
  if (strength === 0) return image
  const { cols, rows, alpha } = image
  const marks = markLevels(image, invert)
  const size = Math.max(4, Math.ceil(Math.max(cols, rows) / BLOCKS))
  const across = Math.ceil(cols / size)
  const down = Math.ceil(rows / size)

  const least = new Float32Array(across * down)
  const bins = 64
  for (let v = 0; v < down; v += 1) {
    for (let u = 0; u < across; u += 1) {
      const histogram = new Uint32Array(bins)
      let count = 0
      for (let y = v * size; y < Math.min(rows, (v + 1) * size); y += 1) {
        for (let x = u * size; x < Math.min(cols, (u + 1) * size); x += 1) {
          histogram[Math.min(bins - 1, Math.max(0, Math.floor(marks[y * cols + x] * bins)))] += 1
          count += 1
        }
      }
      // The lightest fifth: single bright specks say nothing about the paper.
      let bin = 0
      for (let seen = histogram[0]; seen < count / 5; seen += histogram[bin]) bin += 1
      least[v * across + u] = (bin + 0.5) / bins
    }
  }
  // The neighbours' least as well, so a solid mark as large as a block is not taken for paper.
  const paper = least.map((_, i) => {
    const [u, v] = [i % across, Math.floor(i / across)]
    let low = 1
    for (let y = Math.max(0, v - 1); y <= Math.min(down - 1, v + 1); y += 1) {
      for (let x = Math.max(0, u - 1); x <= Math.min(across - 1, u + 1); x += 1) low = Math.min(low, least[y * across + x])
    }
    return low
  })

  const gray = new Float32Array(marks.length)
  for (let y = 0; y < rows; y += 1) {
    const v = Math.min(down - 1, Math.max(0, (y + 0.5) / size - 0.5))
    const [v0, v1] = [Math.floor(v), Math.min(down - 1, Math.floor(v) + 1)]
    for (let x = 0; x < cols; x += 1) {
      const u = Math.min(across - 1, Math.max(0, (x + 0.5) / size - 0.5))
      const [u0, u1] = [Math.floor(u), Math.min(across - 1, Math.floor(u) + 1)]
      const [s, t] = [u - u0, v - v0]
      const shade = (paper[v0 * across + u0] * (1 - s) + paper[v0 * across + u1] * s) * (1 - t)
        + (paper[v1 * across + u0] * (1 - s) + paper[v1 * across + u1] * s) * t
      const i = y * cols + x
      const opaque = alpha ? alpha[i] : 1
      const left = Math.max(0, marks[i] - shade * strength) / Math.max(0.05, 1 - shade * strength)
      const mark = Math.min(opaque, left * (1 + 1.5 * strength))
      gray[i] = invert ? mark : opaque - mark
    }
  }
  return { ...image, gray }
}

/** The cutoff that suits the picture under these settings. */
export function suggestCutoff(whole: TraceImage, { crop, contrast, invert, soft }: Pick<PictureTraceSettings, 'crop' | 'contrast' | 'invert' | 'soft'>): number {
  const clear = raiseContrast(cropPicture(whole, crop), contrast, invert)
  return soft ? ridgeCutoff(inkRidges(markLevels(clear, invert), clear.cols, clear.rows)) : bestCutoff(clear, invert)
}

export function tracePicture(whole: TraceImage, settings: PictureTraceSettings): PictureTraceResult {
  const image = cropPicture(whole, settings.crop)
  if (settings.mode === 'colors') return traceColors(image, settings)
  const clear = raiseContrast(image, settings.contrast, settings.invert)
  return settings.mode === 'centerlines' ? traceCenterlines(clear, settings) : traceImage(clear, settings)
}
