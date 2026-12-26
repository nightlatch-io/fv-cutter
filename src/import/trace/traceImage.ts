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

/**
 * Traces a picture into closed vector outlines. The picture is split into
 * marked and unmarked areas at a brightness cutoff, and the boundary is read
 * off between pixels (marching squares), so antialiased artwork keeps its
 * sub-pixel shape. Transparent areas are never marked.
 */

import type { FeatureOperation, Point, SketchProfile } from '../../types/project'
import type { HeightImage } from '../heightImage/heightImage'
import { transformProfile } from '../normalize'
import type { ClassifiedShape } from '../types'
import { fitClosedOutline } from './fitOutline'

export type TraceImage = Pick<HeightImage, 'width' | 'height' | 'cols' | 'rows' | 'gray' | 'alpha'>

/** More shapes than this is noise rather than a design, and would only slow the project down. */
export const MAX_TRACED_SHAPES = 1000
export const MAX_SMOOTHING = 10

export interface TraceSettings {
  /** 0 to 1: how dark a pixel must be to count as marked (how light, when inverted). */
  threshold: number
  /** Trace the light areas instead of the dark ones. */
  invert: boolean
  /** 0 to `MAX_SMOOTHING`. */
  smoothing: number
  /** Areas smaller than a square with this side are left out, in finished units. */
  smallest: number
  /** Finished width of the whole picture. */
  width: number
}

export interface TracedOutline {
  /** In finished units, the picture's top left corner at 0,0 and Y down, like the sketch. */
  profile: SketchProfile
  /** The boundary of an opening inside a marked area. */
  hole: boolean
  area: number
}

export type TraceResult =
  | { ok: true; outlines: TracedOutline[] }
  | { ok: false; reason: 'invalid-size' | 'empty' | 'too-many'; count: number }

/** What the marked areas become: cut into the stock, left standing, or plain lines. */
export type TraceUse = 'carve' | 'cutout' | 'lines'

/** How strongly each sample is marked, 0 to 1. */
function markLevels(image: TraceImage, invert: boolean): Float32Array {
  const { gray, alpha } = image
  // `gray` already carries the opacity, so transparent samples come out 0 either way.
  return invert ? gray : gray.map((value, i) => (alpha ? alpha[i] : 1) - value)
}

/** Otsu's cutoff: the level that best separates the picture into two groups. */
function bestThreshold(levels: Float32Array): number {
  const bins = 256
  const histogram = new Float64Array(bins)
  for (const level of levels) histogram[Math.min(bins - 1, Math.max(0, Math.round(level * (bins - 1))))] += 1
  let sum = 0
  for (let i = 0; i < bins; i += 1) sum += i * histogram[i]
  let below = 0
  let belowSum = 0
  let best = -1
  let from = 0
  let to = 0
  for (let i = 0; i < bins - 1; i += 1) {
    below += histogram[i]
    belowSum += i * histogram[i]
    const above = levels.length - below
    if (below === 0 || above === 0) continue
    const gap = belowSum / below - (sum - belowSum) / above
    const spread = below * above * gap * gap
    if (spread > best * (1 + 1e-9)) {
      best = spread
      from = i
      to = i
    } else if (spread >= best * (1 - 1e-9)) {
      to = i
    }
  }
  // Empty levels between two flat colours all score the same: take their middle.
  return best < 0 ? 0.5 : ((from + to + 1) / 2) / (bins - 1)
}

/** Starting settings read from the picture: its best cutoff, and the lighter side when the background is dark. */
export function suggestTrace(image: TraceImage): Pick<TraceSettings, 'threshold' | 'invert'> {
  const { cols, rows } = image
  const dark = markLevels(image, false)
  const threshold = bestThreshold(dark)
  let border = 0
  let marked = 0
  const visit = (at: number): void => {
    border += 1
    if (dark[at] > threshold) marked += 1
  }
  for (let x = 0; x < cols; x += 1) {
    visit(x)
    visit((rows - 1) * cols + x)
  }
  for (let y = 1; y < rows - 1; y += 1) {
    visit(y * cols)
    visit(y * cols + cols - 1)
  }
  if (marked > border / 2) return { threshold: 1 - threshold, invert: true }
  // White artwork on a transparent background has nothing dark to find.
  if (image.alpha && dark.every((level) => level < 0.1)) return { threshold: bestThreshold(image.gray), invert: true }
  return { threshold, invert: false }
}

/** Blurred levels with an unmarked border one sample wide, so every boundary closes. */
function paddedLevels(levels: Float32Array, cols: number, rows: number, sigma: number): Float32Array {
  const radius = Math.max(1, Math.ceil(sigma * 2.5))
  const kernel = Float32Array.from({ length: radius * 2 + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)))
  const total = kernel.reduce((sum, weight) => sum + weight, 0)
  for (let i = 0; i < kernel.length; i += 1) kernel[i] /= total
  const across = new Float32Array(levels.length)
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      let sum = 0
      for (let k = -radius; k <= radius; k += 1) sum += levels[y * cols + Math.min(cols - 1, Math.max(0, x + k))] * kernel[k + radius]
      across[y * cols + x] = sum
    }
  }
  const width = cols + 2
  const out = new Float32Array(width * (rows + 2))
  for (let y = 0; y < rows; y += 1) {
    const target = (y + 1) * width + 1
    for (let k = -radius; k <= radius; k += 1) {
      const source = Math.min(rows - 1, Math.max(0, y + k)) * cols
      const weight = kernel[k + radius]
      for (let x = 0; x < cols; x += 1) out[target + x] += across[source + x] * weight
    }
  }
  return out
}

/**
 * Closed boundaries between marked and unmarked samples, in sample
 * coordinates with the picture's corner at 0,0. Marked areas are always on the
 * same side, so an outer boundary and a hole run opposite ways round.
 */
function boundaries(levels: Float32Array, width: number, height: number, threshold: number): Point[][] {
  // An edge joins a sample to its right (even id) or lower (odd id) neighbour.
  const next = new Int32Array(width * height * 2).fill(-1)
  const starts: number[] = []
  const link = (from: number, to: number): void => {
    next[from] = to
    starts.push(from)
  }
  for (let y = 0; y < height - 1; y += 1) {
    for (let x = 0; x < width - 1; x += 1) {
      const at = y * width + x
      const a = levels[at] > threshold
      const b = levels[at + 1] > threshold
      const c = levels[at + width + 1] > threshold
      const d = levels[at + width] > threshold
      if (a === b && b === c && c === d) continue
      const top = at * 2
      const left = top + 1
      const right = (at + 1) * 2 + 1
      const bottom = (at + width) * 2
      // Going clockwise round the cell, the boundary enters where marked turns
      // unmarked and leaves at the turn back.
      if (a && c && !b && !d) {
        // Saddle: the average decides whether the marked corners are joined.
        const joined = (levels[at] + levels[at + 1] + levels[at + width] + levels[at + width + 1]) / 4 > threshold
        link(top, joined ? right : left)
        link(bottom, joined ? left : right)
        continue
      }
      if (b && d && !a && !c) {
        const joined = (levels[at] + levels[at + 1] + levels[at + width] + levels[at + width + 1]) / 4 > threshold
        link(right, joined ? bottom : top)
        link(left, joined ? top : bottom)
        continue
      }
      const from = a && !b ? top : b && !c ? right : c && !d ? bottom : left
      const to = !a && b ? top : !b && c ? right : !c && d ? bottom : left
      link(from, to)
    }
  }
  const crossing = (edge: number): Point => {
    const at = edge >> 1
    const vertical = (edge & 1) === 1
    const from = levels[at]
    const to = levels[vertical ? at + width : at + 1]
    const t = (threshold - from) / (to - from)
    // Sample centres sit half a sample in; the padding shifts them by one more.
    const x = (at % width) - 0.5
    const y = Math.floor(at / width) - 0.5
    return vertical ? { x, y: y + t } : { x: x + t, y }
  }
  const loops: Point[][] = []
  for (const start of starts) {
    if (next[start] < 0) continue
    const loop: Point[] = []
    let edge = start
    while (next[edge] >= 0) {
      loop.push(crossing(edge))
      const following = next[edge]
      next[edge] = -1
      edge = following
    }
    loops.push(loop)
  }
  return loops
}

function signedArea(points: Point[]): number {
  let sum = 0
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    sum += a.x * b.y - b.x * a.y
  }
  return sum / 2
}

export function traceImage(image: TraceImage, settings: TraceSettings): TraceResult {
  const { cols, rows } = image
  const { threshold, invert, width } = settings
  if (!(width > 0) || !Number.isFinite(width) || !(settings.smallest >= 0) || !(threshold > 0 && threshold < 1)) {
    return { ok: false, reason: 'invalid-size', count: 0 }
  }
  const smoothing = Math.min(MAX_SMOOTHING, Math.max(0, settings.smoothing))
  const levels = paddedLevels(markLevels(image, invert), cols, rows, 0.3 + smoothing * 0.25)
  const scaleX = width / cols
  const scaleY = (width * image.height) / image.width / rows
  // Under four samples there is no shape left to see, whatever the finished size.
  const smallestArea = Math.max(4, settings.smallest ** 2 / (scaleX * scaleY))
  const found = boundaries(levels, cols + 2, rows + 2, threshold)
    .map((points) => ({ points, area: signedArea(points) }))
    .filter(({ area }) => Math.abs(area) >= smallestArea)
    // Containers before what they contain: the project folds features in order.
    .sort((a, b) => Math.abs(b.area) - Math.abs(a.area))
  if (found.length === 0) return { ok: false, reason: 'empty', count: 0 }
  if (found.length > MAX_TRACED_SHAPES) return { ok: false, reason: 'too-many', count: found.length }

  const toFinished = { a: scaleX, b: 0, c: 0, d: scaleY, e: 0, f: 0 }
  const fit = {
    tolerance: 0.3 + smoothing * 0.12,
    cornerAngle: ((45 + smoothing * 6) * Math.PI) / 180,
    cornerReach: 4,
  }
  return {
    ok: true,
    outlines: found.map(({ points, area }) => ({
      profile: transformProfile(fitClosedOutline(points, fit), toFinished),
      hole: area < 0,
      area: Math.abs(area) * scaleX * scaleY,
    })),
  }
}

/** Traced outlines as shapes to import, moved by `offset`, in one folder named after the picture. */
export function tracedShapes(outlines: TracedOutline[], use: TraceUse, name: string, offset: Point): ClassifiedShape[] {
  const operation = (hole: boolean): FeatureOperation => {
    if (use === 'lines') return 'line'
    return (use === 'carve') === hole ? 'add' : 'subtract'
  }
  return outlines.map(({ profile, hole }, sourceIndex) => ({
    name,
    sourceType: 'image',
    layerName: name,
    profile: transformProfile(profile, { a: 1, b: 0, c: 0, d: 1, e: offset.x, f: offset.y }),
    operation: operation(hole),
    sourceIndex,
  }))
}
