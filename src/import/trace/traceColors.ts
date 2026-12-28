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
 * Traces a picture color by color. Colors are taken from the flat parts of the
 * picture, and the blended samples along an edge are shared between the two
 * colors that meet there, so antialiasing gives neither a color of its own nor
 * a ragged edge.
 */

import {
  MAX_TRACED_SHAPES,
  finishOutline,
  hasUsableSize,
  outlineLevels,
  sampleSize,
  type TraceImage,
  type TraceResult,
  type TraceSettings,
} from './traceImage'

export const MIN_COLORS = 2
export const MAX_COLORS = 12

export interface ColorTraceSettings extends Pick<TraceSettings, 'smoothing' | 'corners' | 'smallest' | 'width'> {
  /** How many colors to tell apart, or null for as many as the picture seems to have. */
  colors: number | null
  /** Colors left out, or null to leave out only the background. */
  skipped: readonly string[] | null
  /** Colors traced as part of another one, from the color to the one it joins. */
  joined?: Readonly<Record<string, string>>
}

export interface PaletteColor {
  /** `#rrggbb`. */
  color: string
  /** Part of the visible picture, 0 to 1. */
  share: number
  /** The color round the picture's border. */
  background: boolean
}

export type ColorTraceResult = TraceResult & { palette: PaletteColor[] }

type Triple = [number, number, number]

/** No color: a transparent sample. */
const NONE = 255
/** Lab distances: neighbours this close are one flat area, and colors this close look alike. */
const FLAT = 6
const ALIKE = 14
/** How far a sample may be from the exact blend of two colors, in 0 to 255 channel values. */
const BLEND_ERROR = 24
/** Samples either side in which the two colors of an edge are looked for. */
const EDGE_REACH = 3
/** Rarer colors than this are noise. */
const LEAST_SHARE = 0.0005

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4))

function lab(r: number, g: number, b: number): Triple {
  const [lr, lg, lb] = [LINEAR[r], LINEAR[g], LINEAR[b]]
  const f = (t: number): number => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  const x = f((0.4124 * lr + 0.3576 * lg + 0.1805 * lb) / 0.9505)
  const y = f(0.2126 * lr + 0.7152 * lg + 0.0722 * lb)
  const z = f((0.0193 * lr + 0.1192 * lg + 0.9505 * lb) / 1.089)
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}

const apart = (a: Triple, b: Triple): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const hex = (rgb: Triple): string => `#${rgb.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`

interface Cluster {
  sum: Triple
  count: number
  lab: Triple
}

function mean({ sum, count }: Cluster): Triple {
  return [Math.round(sum[0] / count), Math.round(sum[1] / count), Math.round(sum[2] / count)]
}

/** The picture's main colors: like ones are joined, closest first, until few enough differ. */
function findPalette(rgb: Uint8Array, use: Uint8Array, wanted: number | null): Triple[] {
  // Grouped to 32 levels a channel first, which leaves few enough to compare.
  const bins = new Map<number, { sum: Triple; count: number }>()
  let total = 0
  for (let i = 0; i < use.length; i += 1) {
    if (!use[i]) continue
    const at = i * 3
    const key = ((rgb[at] >> 3) << 10) | ((rgb[at + 1] >> 3) << 5) | (rgb[at + 2] >> 3)
    let bin = bins.get(key)
    if (!bin) bins.set(key, (bin = { sum: [0, 0, 0], count: 0 }))
    for (let c = 0; c < 3; c += 1) bin.sum[c] += rgb[at + c]
    bin.count += 1
    total += 1
  }
  const join = (into: Cluster, from: { sum: Triple; count: number }): void => {
    for (let c = 0; c < 3; c += 1) into.sum[c] += from.sum[c]
    into.count += from.count
    into.lab = lab(...mean(into))
  }
  const clusters: Cluster[] = []
  for (const bin of [...bins.values()].sort((a, b) => b.count - a.count)) {
    const own: Cluster = { ...bin, lab: [0, 0, 0] }
    own.lab = lab(...mean(own))
    let nearest: Cluster | null = null
    for (const cluster of clusters) if (!nearest || apart(cluster.lab, own.lab) < apart(nearest.lab, own.lab)) nearest = cluster
    if (nearest && (clusters.length >= 48 || apart(nearest.lab, own.lab) < ALIKE / 2)) join(nearest, bin)
    else clusters.push(own)
  }
  let kept = clusters.filter(({ count }) => count >= total * LEAST_SHARE)
  if (kept.length === 0) kept = clusters
  while (kept.length > 1) {
    let best = Infinity
    let pair: [number, number] = [0, 1]
    let gap = 0
    for (let i = 0; i < kept.length; i += 1) {
      for (let j = i + 1; j < kept.length; j += 1) {
        const difference = apart(kept[i].lab, kept[j].lab)
        // A small area gives way a little sooner than a large one.
        const cost = difference * (Math.min(kept[i].count, kept[j].count) / total) ** 0.1
        if (cost < best) {
          best = cost
          pair = [i, j]
          gap = difference
        }
      }
    }
    if (kept.length <= (wanted ?? MAX_COLORS) && (wanted !== null || gap >= ALIKE)) break
    join(kept[pair[0]], kept[pair[1]])
    kept.splice(pair[1], 1)
  }
  return kept.sort((a, b) => b.count - a.count).map(mean)
}

/** Every sample as a blend of two palette colors: `blend` 0 is all `first`, 1 is all `second`. */
interface Labels {
  first: Uint8Array
  second: Uint8Array
  blend: Float32Array
}

function labelSamples(image: TraceImage, rgb: Uint8Array, flat: Uint8Array, palette: Triple[]): Labels {
  const { cols, rows, alpha } = image
  const count = cols * rows
  const first = new Uint8Array(count).fill(NONE)
  const second = new Uint8Array(count).fill(NONE)
  const blend = new Float32Array(count)
  const labs = palette.map((color) => lab(...color))
  // Nearest palette color for each of 32 levels a channel.
  const nearest = new Uint8Array(32768)
  const difference = new Float32Array(32768)
  for (let key = 0; key < nearest.length; key += 1) {
    const own = lab(((key >> 10) << 3) + 4, (((key >> 5) & 31) << 3) + 4, ((key & 31) << 3) + 4)
    difference[key] = Infinity
    labs.forEach((color, k) => {
      const distance = apart(color, own)
      if (distance < difference[key]) {
        difference[key] = distance
        nearest[key] = k
      }
    })
  }
  const keyAt = (i: number): number => ((rgb[i * 3] >> 3) << 10) | ((rgb[i * 3 + 1] >> 3) << 5) | (rgb[i * 3 + 2] >> 3)

  let waiting: number[] = []
  const settled = new Uint8Array(count)
  for (let i = 0; i < count; i += 1) {
    if (alpha && alpha[i] < 0.02) settled[i] = 1
    else if (flat[i]) {
      first[i] = nearest[keyAt(i)]
      settled[i] = 1
    } else waiting.push(i)
  }

  /** Explains a sample as the blend of two colors nearby. */
  const share = (i: number): boolean => {
    const [x, y] = [i % cols, Math.floor(i / cols)]
    let nearby = 0
    for (let v = Math.max(0, y - EDGE_REACH); v <= Math.min(rows - 1, y + EDGE_REACH); v += 1) {
      for (let u = Math.max(0, x - EDGE_REACH); u <= Math.min(cols - 1, x + EDGE_REACH); u += 1) {
        const at = v * cols + u
        if (settled[at] && first[at] !== NONE && blend[at] === 0) nearby |= 1 << first[at]
      }
    }
    let best = BLEND_ERROR
    for (let a = 0; a < palette.length; a += 1) {
      if (!(nearby & (1 << a))) continue
      for (let b = a; b < palette.length; b += 1) {
        if (!(nearby & (1 << b))) continue
        let [along, length] = [0, 0]
        for (let c = 0; c < 3; c += 1) {
          const step = palette[b][c] - palette[a][c]
          along += (rgb[i * 3 + c] - palette[a][c]) * step
          length += step * step
        }
        const t = length > 0 ? Math.min(1, Math.max(0, along / length)) : 0
        let error = 0
        for (let c = 0; c < 3; c += 1) error += (rgb[i * 3 + c] - palette[a][c] - t * (palette[b][c] - palette[a][c])) ** 2
        if (Math.sqrt(error) < best) {
          best = Math.sqrt(error)
          first[i] = a
          second[i] = b
          blend[i] = t
        }
      }
    }
    return best < BLEND_ERROR
  }

  // Edges between flat areas first; then lines too thin to have a flat middle
  // count as their nearest color, and the edges beside them follow.
  for (const thinLines of [false, true]) {
    if (thinLines) {
      const clear = waiting.filter((i) => difference[keyAt(i)] < ALIKE)
      for (const i of clear) {
        first[i] = nearest[keyAt(i)]
        settled[i] = 1
      }
      waiting = waiting.filter((i) => !settled[i])
    }
    // Settled together, so the order of the samples makes no difference.
    const found = waiting.filter(share)
    for (const i of found) settled[i] = 1
    waiting = waiting.filter((i) => !settled[i])
  }
  for (const i of waiting) first[i] = nearest[keyAt(i)]
  return { first, second, blend }
}

/** Samples like the ones beside, above and below them. */
function flatSamples({ cols, rows, alpha }: TraceImage, rgb: Uint8Array): Uint8Array {
  const flat = new Uint8Array(cols * rows).fill(1)
  const compare = (i: number, j: number): void => {
    const [a, b] = [i * 3, j * 3]
    const step = Math.max(Math.abs(rgb[a] - rgb[b]), Math.abs(rgb[a + 1] - rgb[b + 1]), Math.abs(rgb[a + 2] - rgb[b + 2]))
    // Most neighbours are settled by the channels alone; the rest by how they look.
    if (step <= 4) return
    if (step > 40 || apart(lab(rgb[a], rgb[a + 1], rgb[a + 2]), lab(rgb[b], rgb[b + 1], rgb[b + 2])) > FLAT) {
      flat[i] = 0
      flat[j] = 0
    }
  }
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      const i = y * cols + x
      if (alpha && alpha[i] < 0.98) {
        flat[i] = 0
        continue
      }
      if (x + 1 < cols && !(alpha && alpha[i + 1] < 0.98)) compare(i, i + 1)
      if (y + 1 < rows && !(alpha && alpha[i + cols] < 0.98)) compare(i, i + cols)
    }
  }
  return flat
}

function describePalette({ cols, rows }: TraceImage, palette: Triple[], { first }: Labels): PaletteColor[] {
  const counts = new Array<number>(palette.length).fill(0)
  const border = new Array<number>(palette.length).fill(0)
  let visible = 0
  let edge = 0
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      const label = first[y * cols + x]
      const outer = x === 0 || y === 0 || x === cols - 1 || y === rows - 1
      if (outer) edge += 1
      if (label === NONE) continue
      visible += 1
      counts[label] += 1
      if (outer) border[label] += 1
    }
  }
  const background = border.findIndex((count) => count > edge / 2)
  return palette.map((color, i) => ({ color: hex(color), share: counts[i] / Math.max(1, visible), background: i === background }))
}

export function traceColors(image: TraceImage, settings: ColorTraceSettings): ColorTraceResult {
  const { rgb, alpha, cols, rows } = image
  if (!hasUsableSize(settings)) return { ok: false, reason: 'invalid-size', count: 0, palette: [] }
  if (!rgb) return { ok: false, reason: 'empty', count: 0, palette: [] }
  const flat = flatSamples(image, rgb)
  let flats = 0
  for (const value of flat) flats += value
  // A photo or a sketch may have next to no flat areas: then every visible sample counts.
  const use = flats > cols * rows * 0.05 ? flat : Uint8Array.from(flat, (_, i) => (alpha && alpha[i] < 0.98 ? 0 : 1))
  const colors = findPalette(rgb, use, settings.colors === null ? null : Math.min(MAX_COLORS, Math.max(MIN_COLORS, Math.round(settings.colors))))
  const labels = labelSamples(image, rgb, flat, colors)
  const palette = describePalette(image, colors, labels)

  const scale = sampleSize(image, settings.width)
  const found: { points: { x: number; y: number }[]; area: number; color: string; order: number }[] = []
  const joined = settings.joined ?? {}
  palette.forEach(({ color, background }, label) => {
    if (joined[color] || (settings.skipped ? settings.skipped.includes(color) : background)) return
    const part = palette.map((other, k) => k === label || joined[other.color] === color)
    const levels = new Float32Array(cols * rows)
    for (let i = 0; i < levels.length; i += 1) {
      const level = (part[labels.first[i]] ? 1 - labels.blend[i] : 0) + (part[labels.second[i]] ? labels.blend[i] : 0)
      levels[i] = alpha ? level * alpha[i] : level
    }
    for (const outline of outlineLevels(image, levels, 0.5, settings)) {
      let length = 0
      outline.points.forEach((p, i) => {
        const q = outline.points[(i + 1) % outline.points.length]
        length += Math.hypot(q.x - p.x, q.y - p.y)
      })
      // An opening and the color that fills it share an edge. The opening has
      // to come first, so it counts as half a sample larger all round.
      found.push({ ...outline, color, order: Math.abs(outline.area) + (outline.area < 0 ? length / 2 : 0) })
    }
  })
  if (found.length === 0) return { ok: false, reason: 'empty', count: 0, palette }
  if (found.length > MAX_TRACED_SHAPES) return { ok: false, reason: 'too-many', count: found.length, palette }
  found.sort((a, b) => b.order - a.order)
  return { ok: true, palette, outlines: found.map((outline) => ({ ...finishOutline(outline, scale, settings.smoothing, settings.corners), color: outline.color })) }
}
