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


/** The scissors: takes away the stretch of an outline between the lines that cross it. */

import type { Point, Segment, SketchProfile } from '../types/project'
import { outlineStretch, pointAtPlace, pointOnSegment, stepsFor, type OutlinePlace } from './segmentParts'

export interface TrimmableOutline {
  id: string
  profile: SketchProfile
  /** False for outlines that cut others but cannot be cut themselves. */
  editable: boolean
}

export interface Trim {
  id: string
  /** The stretch that goes. */
  gone: SketchProfile
  /** What is left of the outline: nothing, one or two lines. */
  left: SketchProfile[]
}

interface Step {
  from: Point
  to: Point
  segment: number
  t0: number
  t1: number
}

const FLATNESS = 0.02

function stepsOf(profile: SketchProfile, scale: number): Step[] {
  const out: Step[] = []
  let from = profile.start
  profile.segments.forEach((segment, index) => {
    const count = stepsFor(from, segment, FLATNESS * scale)
    let last = from
    for (let i = 1; i <= count; i += 1) {
      const to = i === count ? segment.to : pointOnSegment(from, segment, i / count)
      out.push({ from: last, to, segment: index, t0: (i - 1) / count, t1: i / count })
      last = to
    }
    from = segment.to
  })
  return out
}

const startOf = (profile: SketchProfile, segment: number): Point => (segment === 0 ? profile.start : profile.segments[segment - 1].to)

/** Closes in on where two segments meet, from a first guess on their polylines. */
function refine(a: [Point, Segment], b: [Point, Segment], t: number, u: number): number {
  const clamp = (value: number): number => Math.min(1, Math.max(0, value))
  let [s, v] = [t, u]
  for (let i = 0; i < 6; i += 1) {
    const [p, q] = [pointOnSegment(...a, s), pointOnSegment(...b, v)]
    const h = 1e-5
    const [p1, q1] = [pointOnSegment(...a, s + h), pointOnSegment(...b, v + h)]
    const [ax, ay, bx, by] = [(p1.x - p.x) / h, (p1.y - p.y) / h, (q1.x - q.x) / h, (q1.y - q.y) / h]
    const det = ay * bx - ax * by
    if (Math.abs(det) < 1e-12) return t
    const [dx, dy] = [q.x - p.x, q.y - p.y]
    s = clamp(s + (bx * dy - by * dx) / det)
    v = clamp(v + (ax * dy - ay * dx) / det)
  }
  // A bad jump would cut somewhere else entirely.
  return Math.abs(s - t) < 0.1 ? s : t
}

/** Places on `target` where another outline, or the outline itself, crosses or touches it. */
function cutsOn(target: SketchProfile, others: readonly SketchProfile[], scale: number): OutlinePlace[] {
  const mine = stepsOf(target, scale)
  const cuts: OutlinePlace[] = []
  const slack = 1e-6
  const compare = (other: SketchProfile, own: boolean): void => {
    const steps = own ? mine : stepsOf(other, scale)
    mine.forEach((a, i) => steps.forEach((b, j) => {
      if (Math.max(a.from.x, a.to.x) < Math.min(b.from.x, b.to.x) || Math.max(b.from.x, b.to.x) < Math.min(a.from.x, a.to.x)
        || Math.max(a.from.y, a.to.y) < Math.min(b.from.y, b.to.y) || Math.max(b.from.y, b.to.y) < Math.min(a.from.y, a.to.y)) return
      if (own && (Math.abs(i - j) < 2 || (target.closed && Math.abs(i - j) === mine.length - 1))) return
      const [rx, ry, sx, sy] = [a.to.x - a.from.x, a.to.y - a.from.y, b.to.x - b.from.x, b.to.y - b.from.y]
      const det = rx * sy - ry * sx
      if (Math.abs(det) < 1e-12 * scale * scale) return
      const t = ((b.from.x - a.from.x) * sy - (b.from.y - a.from.y) * sx) / det
      const u = ((b.from.x - a.from.x) * ry - (b.from.y - a.from.y) * rx) / det
      if (t < -slack || t > 1 + slack || u < -slack || u > 1 + slack) return
      const guess = a.t0 + (a.t1 - a.t0) * Math.min(1, Math.max(0, t))
      const on = b.t0 + (b.t1 - b.t0) * Math.min(1, Math.max(0, u))
      cuts.push({
        segment: a.segment,
        t: refine([startOf(target, a.segment), target.segments[a.segment]], [startOf(other, b.segment), other.segments[b.segment]], guess, on),
      })
    }))
  }
  others.forEach((other) => compare(other, false))
  compare(target, true)
  const sorted = cuts.sort((a, b) => a.segment - b.segment || a.t - b.t)
  const near = (a: OutlinePlace, b: OutlinePlace): boolean => {
    const [p, q] = [pointAtPlace(target, a), pointAtPlace(target, b)]
    return Math.hypot(p.x - q.x, p.y - q.y) < 1e-4 * scale && Math.abs(a.segment + a.t - b.segment - b.t) < 0.01
  }
  return sorted.filter((cut, i) => i === 0 || !near(sorted[i - 1], cut))
}

function nearestPlace(profile: SketchProfile, point: Point, scale: number): { place: OutlinePlace; away: number } {
  let best = { place: { segment: 0, t: 0 }, away: Infinity }
  for (const { from, to, segment, t0, t1 } of stepsOf(profile, scale)) {
    const [dx, dy] = [to.x - from.x, to.y - from.y]
    const length = dx * dx + dy * dy
    const t = length > 0 ? Math.min(1, Math.max(0, ((point.x - from.x) * dx + (point.y - from.y) * dy) / length)) : 0
    const away = Math.hypot(point.x - from.x - dx * t, point.y - from.y - dy * t)
    if (away < best.away) best = { place: { segment, t: t0 + (t1 - t0) * t }, away }
  }
  return best
}

const order = (place: OutlinePlace): number => place.segment + place.t

/** The stretch under the pointer, no further from it than `reach`. */
export function trimAt(outlines: readonly TrimmableOutline[], point: Point, reach: number, scale = 1): Trim | null {
  let hit: { outline: TrimmableOutline; place: OutlinePlace; away: number } | null = null
  for (const outline of outlines) {
    if (!outline.editable || outline.profile.segments.length === 0) continue
    const { place, away } = nearestPlace(outline.profile, point, scale)
    if (away <= reach && (!hit || away < hit.away)) hit = { outline, place, away }
  }
  if (!hit) return null
  const { id, profile } = hit.outline
  const cuts = cutsOn(profile, outlines.filter((outline) => outline.id !== id).map((outline) => outline.profile), scale)
  const at = order(hit.place)
  const before = cuts.filter((cut) => order(cut) <= at).at(-1)
  const after = cuts.find((cut) => order(cut) > at)
  if (profile.closed) {
    const [from, to] = [before ?? cuts.at(-1), after ?? cuts[0]]
    if (!from || !to || order(from) === order(to)) return { id, gone: profile, left: [] }
    return { id, gone: outlineStretch(profile, from, to), left: [outlineStretch(profile, to, from)] }
  }
  const start = { segment: 0, t: 0 }
  const end = { segment: profile.segments.length - 1, t: 1 }
  const pieces = [
    ...(before && order(before) > 1e-9 ? [outlineStretch(profile, start, before)] : []),
    ...(after && order(after) < profile.segments.length - 1e-9 ? [outlineStretch(profile, after, end)] : []),
  ]
  return { id, gone: outlineStretch(profile, before ?? start, after ?? end), left: pieces }
}
