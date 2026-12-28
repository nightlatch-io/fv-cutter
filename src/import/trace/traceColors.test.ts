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
 * Tracing by color: a logo's colors are found and each becomes its own shapes.
 *
 * Run with: npx tsx src/import/trace/traceColors.test.ts
 */

import { tracedShapes, type TraceImage } from './traceImage'
import { traceColors, type ColorTraceSettings } from './traceColors'
import { assert, near } from './traceFixtures'

type Rgb = readonly [number, number, number]
const [WHITE, RED, BLUE, BLACK]: Rgb[] = [[255, 255, 255], [208, 32, 32], [32, 64, 192], [16, 16, 16]]

/** An antialiased picture; `null` is transparent. */
function colorPicture(cols: number, rows: number, color: (x: number, y: number) => Rgb | null): TraceImage {
  const gray = new Float32Array(cols * rows)
  const alpha = new Float32Array(cols * rows)
  const rgb = new Uint8Array(cols * rows * 3)
  for (let i = 0; i < cols * rows; i += 1) {
    const sum = [0, 0, 0]
    let cover = 0
    for (let k = 0; k < 16; k += 1) {
      const c = color((i % cols) + ((k % 4) + 0.5) / 4, Math.floor(i / cols) + (Math.floor(k / 4) + 0.5) / 4)
      if (!c) continue
      cover += 1
      c.forEach((value, channel) => { sum[channel] += value })
    }
    alpha[i] = cover / 16
    if (cover > 0) sum.forEach((value, channel) => { rgb[i * 3 + channel] = Math.round(value / cover) })
    gray[i] = ((0.2126 * rgb[i * 3] + 0.7152 * rgb[i * 3 + 1] + 0.0722 * rgb[i * 3 + 2]) / 255) * alpha[i]
  }
  return { width: cols, height: rows, cols, rows, gray, rgb, alpha: alpha.every((value) => value === 1) ? null : alpha }
}

function trace(image: TraceImage, patch: Partial<ColorTraceSettings> = {}) {
  const result = traceColors(image, { colors: null, skipped: null, smoothing: 2, smallest: 0, width: image.cols, ...patch })
  assert(result.ok, `tracing failed: ${result.ok ? '' : result.reason}`)
  return result
}

/** A red disc with a blue dot in it, beside a black square, on white. */
const logo = (background: Rgb | null) => (x: number, y: number): Rgb | null => {
  const r = Math.hypot(x - 60, y - 60)
  if (r < 15) return BLUE
  if (r < 40) return RED
  return x > 120 && x < 170 && y > 30 && y < 80 ? BLACK : background
}

// ── The logo's own colors are found, without the in-between edge colors ─
{
  const { palette, outlines } = trace(colorPicture(200, 120, logo(WHITE)))
  assert(palette.length === 4, `four colors, got ${palette.map(({ color }) => color).join()}`)
  assert(palette[0].color === '#ffffff' && palette[0].background, 'white is the background')
  assert(palette.filter(({ background }) => background).length === 1, 'one background')
  for (const color of ['#d02020', '#2040c0', '#101010']) assert(palette.some((entry) => entry.color === color), `found ${color}`)
  assert(outlines.length === 4, `disc, its opening, dot and square, got ${outlines.length}`)
  assert(outlines.every(({ color }) => color !== '#ffffff'), 'the background is not traced')
  const area = (color: string, hole = false) => outlines.find((o) => o.color === color && o.hole === hole)?.area ?? 0
  near(area('#d02020'), Math.PI * 1600, 60, 'disc')
  near(area('#d02020', true), Math.PI * 225, 25, 'opening')
  near(area('#2040c0'), Math.PI * 225, 25, 'dot')
  near(area('#101010'), 2500, 40, 'square')
  // The opening is filled before the dot is cut, or the dot would vanish.
  const order = outlines.map(({ color, hole }) => `${color}${hole ? ' hole' : ''}`)
  assert(order.indexOf('#d02020 hole') < order.indexOf('#2040c0'), `order: ${order.join(', ')}`)
}

// ── Each color gets its own folder ──────────────────────────────────────
{
  const { outlines } = trace(colorPicture(200, 120, logo(WHITE)))
  const folders = new Set(tracedShapes(outlines, 'carve', 'logo', { x: 0, y: 0 }).map(({ layerName }) => layerName))
  assert([...folders].sort().join() === 'logo #101010,logo #2040c0,logo #d02020', `folders: ${[...folders].join()}`)
}

// ── Chosen colors, and fewer colors than the picture has ────────────────
{
  const image = colorPicture(200, 120, logo(WHITE))
  const { outlines } = trace(image, { skipped: ['#ffffff', '#101010', '#2040c0'] })
  assert(outlines.length === 2 && outlines.every(({ color }) => color === '#d02020'), 'only red')
  assert(trace(image, { colors: 2 }).palette.length === 2, 'two colors when asked')
  const none = traceColors(image, { colors: null, skipped: ['#ffffff', '#101010', '#2040c0', '#d02020'], smoothing: 2, smallest: 0, width: 200 })
  assert(!none.ok && none.reason === 'empty' && none.palette.length === 4, 'nothing chosen still lists the colors')
}

// ── Transparent artwork has no background color to skip ─────────────────
{
  const { palette, outlines } = trace(colorPicture(200, 120, logo(null)))
  assert(palette.length === 3 && palette.every(({ background }) => !background), 'three colors, none the background')
  near(outlines[0].area, Math.PI * 1600, 60, 'disc on transparent')
}

// ── Thin lines keep their color ─────────────────────────────────────────
{
  const { outlines } = trace(colorPicture(160, 100, (x, y) => {
    if (y > 20 && y < 60 && x > 20 && x < 60) return BLACK
    return y > 80 && y < 82.4 && x > 20 && x < 140 ? BLACK : WHITE
  }))
  assert(outlines.length === 2, `square and line, got ${outlines.length}`)
  near(outlines[1].area, 288, 60, 'line area')
}

// ── Joined colors are traced as one shape ───────────────────────────────
{
  const image = colorPicture(200, 120, logo(WHITE))
  const { palette } = trace(image)
  const red = palette.find(({ color }) => color.startsWith('#d'))!.color
  const blue = palette.find(({ color }) => color.endsWith('c0'))!.color
  const joined = trace(image, { joined: { [blue]: red } }).outlines
  assert(joined.length === 2, `the disc without a hole and the square, got ${joined.length}`)
  const disc = joined.find(({ color }) => color === red)!
  near(disc.area, Math.PI * 1600, 60, 'the whole disc')
}

console.log('traceColors tests passed')
