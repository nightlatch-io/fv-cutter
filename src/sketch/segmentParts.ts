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


/** Points on lines, arcs and curves by their share of the way along, and the piece between two of them. */

import type { Point, Segment, SketchProfile } from '../types/project'

const FULL_TURN = Math.PI * 2

/** How far an arc turns, in radians; negative when the angle falls. A circle turns all the way. */
export function arcSweep(from: Point, segment: Extract<Segment, { type: 'arc' | 'circle' }>): number {
  if (segment.type === 'circle') return segment.clockwise ? -FULL_TURN : FULL_TURN
  const start = Math.atan2(from.y - segment.center.y, from.x - segment.center.x)
  const end = Math.atan2(segment.to.y - segment.center.y, segment.to.x - segment.center.x)
  const turn = (((segment.clockwise ? start - end : end - start) % FULL_TURN) + FULL_TURN) % FULL_TURN
  return segment.clockwise ? -turn : turn
}

export function pointOnSegment(from: Point, segment: Segment, t: number): Point {
  if (segment.type === 'line') return { x: from.x + (segment.to.x - from.x) * t, y: from.y + (segment.to.y - from.y) * t }
  if (segment.type === 'bezier') {
    const { control1, control2, to } = segment
    const u = 1 - t
    const [a, b, c, d] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]
    return {
      x: a * from.x + b * control1.x + c * control2.x + d * to.x,
      y: a * from.y + b * control1.y + c * control2.y + d * to.y,
    }
  }
  const angle = Math.atan2(from.y - segment.center.y, from.x - segment.center.x) + arcSweep(from, segment) * t
  const radius = Math.hypot(from.x - segment.center.x, from.y - segment.center.y)
  return { x: segment.center.x + radius * Math.cos(angle), y: segment.center.y + radius * Math.sin(angle) }
}

/** Straight steps that stay within `flatness` of the segment. */
export function stepsFor(from: Point, segment: Segment, flatness: number, most = 400): number {
  if (segment.type === 'line') return 1
  if (segment.type === 'bezier') {
    const { control1, control2, to } = segment
    const bend = Math.max(
      Math.hypot(from.x - 2 * control1.x + control2.x, from.y - 2 * control1.y + control2.y),
      Math.hypot(control1.x - 2 * control2.x + to.x, control1.y - 2 * control2.y + to.y),
    )
    return Math.min(most, Math.max(2, Math.ceil(Math.sqrt((0.75 * bend) / flatness))))
  }
  const radius = Math.hypot(from.x - segment.center.x, from.y - segment.center.y)
  const step = 2 * Math.acos(Math.max(0, 1 - flatness / Math.max(radius, flatness)))
  return Math.min(most, Math.max(4, Math.ceil(Math.abs(arcSweep(from, segment)) / Math.max(step, 1e-3))))
}

/**
 * The part of a segment between two shares of the way, in either direction.
 * `start` and `end` are where it begins and ends when known more exactly.
 */
export function segmentPart(from: Point, segment: Segment, t0: number, t1: number, start: Point, end: Point): Segment {
  if (segment.type === 'line') return { type: 'line', to: end }
  if (t0 === 0 && t1 === 1) return { ...segment, to: end }
  if (segment.type === 'bezier') {
    const { control1, control2, to } = segment
    const slope = (t: number): Point => {
      const u = 1 - t
      const d = (a: number, b: number, c: number, e: number): number => 3 * (u * u * (b - a) + 2 * u * t * (c - b) + t * t * (e - c))
      return { x: d(from.x, control1.x, control2.x, to.x), y: d(from.y, control1.y, control2.y, to.y) }
    }
    const [out, into] = [slope(t0), slope(t1)]
    const third = (t1 - t0) / 3
    return {
      type: 'bezier',
      control1: { x: start.x + out.x * third, y: start.y + out.y * third },
      control2: { x: end.x - into.x * third, y: end.y - into.y * third },
      to: end,
    }
  }
  const clockwise = t1 > t0 ? segment.clockwise : !segment.clockwise
  if (segment.type === 'circle' && Math.abs(t1 - t0) === 1) return { ...segment, clockwise, to: end }
  return { type: 'arc', center: { ...segment.center }, clockwise, to: end }
}

/** A place on an outline: which segment, and the share of the way along it. */
export interface OutlinePlace {
  segment: number
  t: number
}

export function pointAtPlace(profile: SketchProfile, { segment, t }: OutlinePlace): Point {
  return pointOnSegment(segment === 0 ? profile.start : profile.segments[segment - 1].to, profile.segments[segment], t)
}

/** The stretch between two places, going forward; past the end of a closed outline it goes on at its start. */
export function outlineStretch(profile: SketchProfile, from: OutlinePlace, to: OutlinePlace): SketchProfile {
  const { segments } = profile
  const start = pointAtPlace(profile, from)
  const end = pointAtPlace(profile, to)
  const out: Segment[] = []
  let at = start
  let index = from.segment
  let t0 = from.t
  const wraps = to.segment < from.segment || (to.segment === from.segment && to.t <= from.t)
  let turned = !wraps
  for (;;) {
    const last = turned && index === to.segment
    const t1 = last ? to.t : 1
    const next = last ? end : segments[index].to
    if (t1 > t0) out.push(segmentPart(index === 0 ? profile.start : segments[index - 1].to, segments[index], t0, t1, at, next))
    if (last) break
    at = next
    t0 = 0
    index += 1
    if (index === segments.length) {
      index = 0
      turned = true
    }
  }
  return { start, segments: out, closed: false }
}

/** Area inside a closed outline, exact but for curves; its sign tells which way the outline runs. */
export function enclosedArea(profile: SketchProfile): number {
  let sum = 0
  let from = profile.start
  for (const segment of profile.segments) {
    const { to } = segment
    sum += (from.x * to.y - to.x * from.y) / 2
    if (segment.type === 'arc' || segment.type === 'circle') {
      const sweep = arcSweep(from, segment)
      const radius = Math.hypot(from.x - segment.center.x, from.y - segment.center.y)
      sum += (radius * radius * (sweep - (segment.type === 'circle' ? 0 : Math.sin(sweep)))) / 2
    } else if (segment.type === 'bezier') {
      const cross = (a: Point, b: Point): number => a.x * b.y - b.x * a.y
      const { control1: b, control2: c } = segment
      // Exact area between a cubic and its chord.
      sum += (3 * (2 * cross(from, b) + cross(from, c) - 2 * cross(from, to) + cross(b, c) + cross(b, to) + 2 * cross(c, to))) / 20
    }
    from = to
  }
  return sum + (from.x * profile.start.y - profile.start.x * from.y) / 2
}
