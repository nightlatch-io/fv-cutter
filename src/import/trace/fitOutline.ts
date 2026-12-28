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
 * Turns a dense closed outline into a few line and bezier segments
 * (Schneider's least-squares fit). Sharp turns stay sharp; everything between
 * them is one smooth run, so the result has nodes worth editing.
 */

import type { Point, Segment, SketchProfile } from '../../types/project'

export interface FitOptions {
  /** Largest distance between the outline and the fitted curve, in outline units. */
  tolerance: number
  /** A turn sharper than this many radians is a corner. */
  cornerAngle: number
  /** Distance along the outline over which a turn is measured. */
  cornerReach: number
  /** Samples either side of a split that give its direction; fewer suits widely spaced points. */
  tangentReach?: number
}

const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y })
const dot = (a: Point, b: Point): number => a.x * b.x + a.y * b.y
const along = (p: Point, direction: Point, distance: number): Point => ({ x: p.x + direction.x * distance, y: p.y + direction.y * distance })
const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y)

function unit(v: Point): Point {
  const length = Math.hypot(v.x, v.y)
  return length > 0 ? { x: v.x / length, y: v.y / length } : { x: 0, y: 0 }
}

/** Points at an even spacing round a closed outline, so a turn is measured over the same length everywhere. */
function resample(points: Point[], spacing: number): Point[] {
  let total = 0
  for (let i = 0; i < points.length; i += 1) total += distance(points[i], points[(i + 1) % points.length])
  const count = Math.max(8, Math.round(total / spacing))
  const step = total / count
  const out: Point[] = []
  let walked = 0
  for (let i = 0; i < points.length && out.length < count; i += 1) {
    const from = points[i]
    const to = points[(i + 1) % points.length]
    const length = distance(from, to)
    while (out.length < count && out.length * step < walked + length) {
      const t = (out.length * step - walked) / length
      out.push({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t })
    }
    walked += length
  }
  return out
}

/** Indices of the sharpest point of every corner. */
function findCorners(points: Point[], reach: number, angle: number): number[] {
  const n = points.length
  if (n < reach * 3) return []
  const turns = points.map((p, i) => {
    const before = unit(sub(p, points[(i - reach + n) % n]))
    const after = unit(sub(points[(i + reach) % n], p))
    return Math.acos(Math.min(1, Math.max(-1, dot(before, after))))
  })
  const corners: number[] = []
  for (let i = 0; i < n; i += 1) {
    if (turns[i] < angle) continue
    let sharpest = true
    for (let k = 1; k <= reach && sharpest; k += 1) {
      if (turns[(i + k) % n] > turns[i] || turns[(i - k + n) % n] >= turns[i]) sharpest = false
    }
    if (sharpest) corners.push(i)
  }
  return corners
}

/** Samples either side of a smooth point that give its direction; fewer would follow the pixel steps. */
const TANGENT_REACH = 6

type Cubic = [Point, Point, Point, Point]

function cubicAt([a, b, c, d]: Cubic, t: number): Point {
  const s = 1 - t
  const [w0, w1, w2, w3] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t]
  return { x: a.x * w0 + b.x * w1 + c.x * w2 + d.x * w3, y: a.y * w0 + b.y * w1 + c.y * w2 + d.y * w3 }
}

/** Least-squares cubic through both ends with the given end directions. */
function generateCubic(points: Point[], first: number, last: number, params: number[], startDir: Point, endDir: Point): Cubic {
  const a = points[first]
  const d = points[last]
  let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0
  for (let i = first; i <= last; i += 1) {
    const t = params[i - first]
    const s = 1 - t
    const b1 = 3 * s * s * t
    const b2 = 3 * s * t * t
    const a1 = { x: startDir.x * b1, y: startDir.y * b1 }
    const a2 = { x: endDir.x * b2, y: endDir.y * b2 }
    const near = s * s * s + b1
    const far = b2 + t * t * t
    const rest = { x: points[i].x - a.x * near - d.x * far, y: points[i].y - a.y * near - d.y * far }
    c00 += dot(a1, a1)
    c01 += dot(a1, a2)
    c11 += dot(a2, a2)
    x0 += dot(a1, rest)
    x1 += dot(a2, rest)
  }
  const chord = distance(a, d)
  const det = c00 * c11 - c01 * c01
  let startLength = Math.abs(det) > 1e-12 ? (x0 * c11 - x1 * c01) / det : 0
  let endLength = Math.abs(det) > 1e-12 ? (c00 * x1 - c01 * x0) / det : 0
  // Negative or runaway handles make loops; a third of the chord is the safe fallback.
  if (startLength < chord * 1e-3 || endLength < chord * 1e-3 || startLength > chord * 3 || endLength > chord * 3) {
    startLength = chord / 3
    endLength = chord / 3
  }
  return [a, along(a, startDir, startLength), along(d, endDir, endLength), d]
}

/** One Newton step towards the parameter of the closest point on the curve. */
function refine(curve: Cubic, p: Point, t: number): number {
  const [a, b, c, d] = curve
  const s = 1 - t
  const at = sub(cubicAt(curve, t), p)
  const [ab, bc, cd] = [sub(b, a), sub(c, b), sub(d, c)]
  const d1 = {
    x: 3 * (ab.x * s * s + 2 * bc.x * s * t + cd.x * t * t),
    y: 3 * (ab.y * s * s + 2 * bc.y * s * t + cd.y * t * t),
  }
  const d2 = {
    x: 6 * ((bc.x - ab.x) * s + (cd.x - bc.x) * t),
    y: 6 * ((bc.y - ab.y) * s + (cd.y - bc.y) * t),
  }
  const slope = dot(d1, d1) + dot(at, d2)
  return Math.abs(slope) < 1e-12 ? t : Math.min(1, Math.max(0, t - dot(at, d1) / slope))
}

function isStraight(points: Point[], first: number, last: number, tolerance: number): boolean {
  const a = points[first]
  const length = distance(points[last], a)
  // A loop back to its own corner has no direction, and is anything but straight.
  if (length === 0) return false
  const direction = unit(sub(points[last], a))
  for (let i = first + 1; i < last; i += 1) {
    const v = sub(points[i], a)
    const forward = dot(v, direction)
    if (Math.abs(v.x * direction.y - v.y * direction.x) > tolerance || forward < -tolerance || forward > length + tolerance) return false
  }
  return true
}

function fitRun(points: Point[], first: number, last: number, startDir: Point, endDir: Point, options: FitOptions, out: Segment[]): void {
  const end = points[last]
  if (last - first < 2 || isStraight(points, first, last, options.tolerance * 0.6)) {
    out.push({ type: 'line', to: end })
    return
  }
  const params = [0]
  for (let i = first + 1; i <= last; i += 1) params.push(params[params.length - 1] + distance(points[i - 1], points[i]))
  const total = params[params.length - 1]
  for (let i = 0; i < params.length; i += 1) params[i] /= total

  let split = first + 1
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const curve = generateCubic(points, first, last, params, startDir, endDir)
    let worst = 0
    for (let i = first + 1; i < last; i += 1) {
      const error = distance(cubicAt(curve, params[i - first]), points[i])
      if (error > worst) {
        worst = error
        split = i
      }
    }
    if (worst <= options.tolerance) {
      out.push({ type: 'bezier', control1: curve[1], control2: curve[2], to: end })
      return
    }
    if (worst > options.tolerance * 6) break
    for (let i = 1; i < params.length - 1; i += 1) params[i] = refine(curve, points[first + i], params[i])
  }
  // Both halves share the direction at the split, so the join stays smooth.
  const reach = Math.min(options.tangentReach ?? TANGENT_REACH, split - first, last - split)
  const forward = unit(sub(points[split + reach], points[split - reach]))
  const backward = { x: -forward.x, y: -forward.y }
  fitRun(points, first, split, startDir, backward, options, out)
  fitRun(points, split, last, forward, endDir, options, out)
}

/** Samples beside a corner that the pixel grid and the blur have rounded off. */
const ROUNDED = 2

/** Where the outline's two sides would meet at a corner, or null when that is not close by. */
function sharpCorner(points: Point[], corner: number, reach: number): Point | null {
  const n = points.length
  const side = (direction: 1 | -1): { at: Point; direction: Point } => {
    const at = points[(corner + direction * ROUNDED + n) % n]
    return { at, direction: unit(sub(at, points[(corner + direction * (ROUNDED + reach) + n) % n])) }
  }
  const before = side(-1)
  const after = side(1)
  const cross = before.direction.x * after.direction.y - before.direction.y * after.direction.x
  if (Math.abs(cross) < 0.2) return null
  const gap = sub(after.at, before.at)
  const meeting = along(before.at, before.direction, (gap.x * after.direction.y - gap.y * after.direction.x) / cross)
  return distance(meeting, points[corner]) <= ROUNDED ? meeting : null
}

/** Points at an even spacing along an open line, both ends kept. */
function resampleOpen(points: Point[], spacing: number): Point[] {
  let total = 0
  for (let i = 1; i < points.length; i += 1) total += distance(points[i - 1], points[i])
  const count = Math.max(1, Math.round(total / spacing))
  const out: Point[] = [points[0]]
  let walked = 0
  for (let i = 1; i < points.length; i += 1) {
    const length = distance(points[i - 1], points[i])
    while (out.length < count && (out.length * total) / count < walked + length) {
      out.push(along(points[i - 1], unit(sub(points[i], points[i - 1])), (out.length * total) / count - walked))
    }
    walked += length
  }
  out.push(points[points.length - 1])
  return out
}

/** An open line as an open profile that starts and ends where the line does. */
export function fitOpenLine(line: Point[], options: FitOptions): SketchProfile {
  const points = resampleOpen(line, 1)
  const last = points.length - 1
  const reach = Math.max(2, Math.round(options.cornerReach))
  // A turn needs its full reach on both sides, or it would wrap round to the other end.
  const corners = findCorners(points, reach, options.cornerAngle).filter((i) => i >= reach + ROUNDED && i <= last - reach - ROUNDED)
  const stops = [0, ...corners, last]
  const at = stops.map((stop, i) => (i > 0 && i < stops.length - 1 ? sharpCorner(points, stop, reach) ?? points[stop] : points[stop]))
  const segments: Segment[] = []
  for (let i = 0; i + 1 < stops.length; i += 1) {
    const [first, end] = [stops[i], stops[i + 1]]
    const skip = (corner: boolean): number => (corner && end - first > ROUNDED * 2 + 2 ? ROUNDED - 1 : 0)
    const run = [at[i], ...points.slice(first + 1 + skip(i > 0), end - skip(i + 2 < stops.length)), at[i + 1]]
    const look = Math.min(3, run.length - 1)
    fitRun(run, 0, run.length - 1, unit(sub(run[look], run[0])), unit(sub(run[run.length - 1 - look], run[run.length - 1])), options, segments)
  }
  return { start: { ...points[0] }, segments, closed: false }
}

/** A closed outline (its last point joins its first) as a closed profile. */
export function fitClosedOutline(outline: Point[], options: FitOptions): SketchProfile {
  // One sample per outline unit: outlines come from a pixel grid.
  const points = resample(outline, 1)
  const n = points.length
  const reach = Math.max(2, Math.round(options.cornerReach))
  const corners = findCorners(points, reach, options.cornerAngle)
  const origin = corners[0] ?? 0
  const loop = Array.from({ length: n + 1 }, (_, i) => points[(origin + i) % n])
  const segments: Segment[] = []
  const sharp = corners.map((corner) => sharpCorner(points, corner, reach) ?? points[corner])
  const start = sharp[0] ?? loop[0]

  if (corners.length === 0) {
    // No corner: start anywhere, with the same direction on both sides of the start.
    const look = Math.min(TANGENT_REACH, n >> 2)
    const forward = unit(sub(points[look], points[n - look]))
    // A single cubic cannot close on itself, so the loop is always at least two.
    const half = n >> 1
    const middle = unit(sub(loop[half + look], loop[half - look]))
    fitRun(loop, 0, half, forward, { x: -middle.x, y: -middle.y }, options, segments)
    fitRun(loop, half, n, middle, { x: -forward.x, y: -forward.y }, options, segments)
  } else {
    const stops = [...corners.map((corner) => corner - origin), n]
    for (let i = 0; i + 1 < stops.length; i += 1) {
      const [first, last] = [stops[i], stops[i + 1]]
      // The rounded samples give way to the corner itself.
      const skip = last - first > ROUNDED * 2 + 2 ? ROUNDED - 1 : 0
      const run = [sharp[i], ...loop.slice(first + 1 + skip, last - skip), sharp[(i + 1) % sharp.length]]
      const end = run.length - 1
      const look = Math.min(3, end)
      fitRun(run, 0, end, unit(sub(run[look], run[0])), unit(sub(run[end - look], run[end])), options, segments)
    }
  }
  return { start: { ...start }, segments, closed: true }
}

/**
 * Curves through given points, with no corner search: the caller has cut the
 * line at its corners. A loop starts and ends at the same point and joins
 * smoothly there; otherwise the end directions can be given.
 */
export function fitSmoothRun(points: Point[], options: FitOptions, ends: { loop?: boolean; startDir?: Point; endDir?: Point } = {}): Segment[] {
  const segments: Segment[] = []
  const last = points.length - 1
  if (ends.loop && last >= 4) {
    const half = last >> 1
    const reach = Math.min(options.tangentReach ?? TANGENT_REACH, last >> 2)
    const forward = unit(sub(points[reach], points[last - reach]))
    const middle = unit(sub(points[half + reach], points[half - reach]))
    fitRun(points, 0, half, forward, { x: -middle.x, y: -middle.y }, options, segments)
    fitRun(points, half, last, middle, { x: -forward.x, y: -forward.y }, options, segments)
    return segments
  }
  fitRun(points, 0, last, ends.startDir ?? endDirection(points, 0, 1), ends.endDir ?? endDirection(points, last, -1), options, segments)
  return segments
}

/** The direction a curve through the first three points leaves in. */
function endDirection(points: Point[], at: number, step: 1 | -1): Point {
  const [a, b, c] = [points[at], points[at + step], points[at + step * 2]]
  if (!c) return unit(sub(b, a))
  const near = distance(a, b)
  const far = near + distance(b, c)
  // Derivative at a of the parabola through the three points.
  return unit({
    x: (b.x - a.x) * far * far - (c.x - a.x) * near * near,
    y: (b.y - a.y) * far * far - (c.y - a.y) * near * near,
  })
}
