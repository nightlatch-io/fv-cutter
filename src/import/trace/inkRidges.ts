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
 * Finds pen strokes by their shape instead of their darkness: a stroke is a
 * crest that falls off to both sides, however blurred or faint it is, and the
 * dip between two strokes that run into each other is not one.
 */

/** Crests are looked for at these widths, in samples (one standard deviation). */
const WIDTHS = [1.2, 1.8, 2.7, 4, 6, 9]
/** A crest as wide as the look taken at it answers with this share of its height. */
const ANSWER = 0.385
/** A dip this strong beside the height of a crest keeps wider looks from bridging it. */
const DIP = 0.25

/** Every `step`th sample of a blurred picture, with the blur measured in the samples of the picture. */
function shrinkBlurred(levels: Float32Array, cols: number, rows: number, sigma: number, step: number): { values: Float32Array; cols: number; rows: number } {
  const radius = Math.ceil(sigma * 3)
  const kernel = Float32Array.from({ length: radius * 2 + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)))
  const total = kernel.reduce((sum, weight) => sum + weight, 0)
  const width = Math.ceil(cols / step)
  const height = Math.ceil(rows / step)
  const across = new Float32Array(width * rows)
  for (let y = 0; y < rows; y += 1) {
    for (let u = 0; u < width; u += 1) {
      let sum = 0
      for (let k = -radius; k <= radius; k += 1) sum += levels[y * cols + Math.min(cols - 1, Math.max(0, u * step + k))] * kernel[k + radius]
      across[y * width + u] = sum / total
    }
  }
  const values = new Float32Array(width * height)
  for (let v = 0; v < height; v += 1) {
    for (let k = -radius; k <= radius; k += 1) {
      const source = Math.min(rows - 1, Math.max(0, v * step + k)) * width
      const weight = kernel[k + radius] / total
      for (let u = 0; u < width; u += 1) values[v * width + u] += across[source + u] * weight
    }
  }
  return { values, cols: width, rows: height }
}

/** How strongly the picture curves down (a crest) and up (a dip) across the steepest direction. */
function curvature({ values, cols, rows }: { values: Float32Array; cols: number; rows: number }, scale: number): { crest: Float32Array; dip: Float32Array } {
  const crest = new Float32Array(values.length)
  const dip = new Float32Array(values.length)
  const at = (x: number, y: number): number => values[Math.min(rows - 1, Math.max(0, y)) * cols + Math.min(cols - 1, Math.max(0, x))]
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      const here = at(x, y)
      const xx = at(x + 1, y) + at(x - 1, y) - 2 * here
      const yy = at(x, y + 1) + at(x, y - 1) - 2 * here
      const xy = (at(x + 1, y + 1) + at(x - 1, y - 1) - at(x + 1, y - 1) - at(x - 1, y + 1)) / 4
      const half = Math.hypot((xx - yy) / 2, xy)
      crest[y * cols + x] = Math.max(0, half - (xx + yy) / 2) * scale
      dip[y * cols + x] = Math.max(0, half + (xx + yy) / 2) * scale
    }
  }
  return { crest, dip }
}

/** For every sample the height of the crest it lies on, 0 to 1, or 0 beside one. */
export function inkRidges(levels: Float32Array, cols: number, rows: number): Float32Array {
  const out = new Float32Array(levels.length)
  const dips = new Float32Array(levels.length)
  for (const sigma of WIDTHS) {
    if (sigma * 6 > Math.min(cols, rows)) break
    const step = Math.max(1, Math.floor(sigma / 1.8))
    const small = shrinkBlurred(levels, cols, rows, sigma, step)
    const { crest, dip } = curvature(small, (sigma / step) ** 2 / ANSWER)
    const read = (values: Float32Array, x: number, y: number): number => {
      const [u, v] = [Math.min(small.cols - 1, x / step), Math.min(small.rows - 1, y / step)]
      const [u0, v0] = [Math.floor(u), Math.floor(v)]
      const [u1, v1] = [Math.min(small.cols - 1, u0 + 1), Math.min(small.rows - 1, v0 + 1)]
      const [s, t] = [u - u0, v - v0]
      return (values[v0 * small.cols + u0] * (1 - s) + values[v0 * small.cols + u1] * s) * (1 - t)
        + (values[v1 * small.cols + u0] * (1 - s) + values[v1 * small.cols + u1] * s) * t
    }
    for (let y = 0; y < rows; y += 1) {
      for (let x = 0; x < cols; x += 1) {
        const i = y * cols + x
        const height = step === 1 ? crest[i] : read(crest, x, y)
        const valley = step === 1 ? dip[i] : read(dip, x, y)
        if (dips[i] <= height * DIP) out[i] = Math.max(out[i], Math.min(1, height))
        dips[i] = Math.max(dips[i], valley - height)
      }
    }
  }
  return out
}

/** Of the clear strokes' crests; what is lower is likely the paper. */
const FAINTEST = 0.33

/** The cutoff that keeps the strokes and leaves the paper's grain. */
export function ridgeCutoff(ridges: Float32Array): number {
  const heights = ridges.filter((height) => height > 0.02).sort()
  return heights.length === 0 ? 0.5 : heights[Math.floor(heights.length * 0.95)] * FAINTEST
}
