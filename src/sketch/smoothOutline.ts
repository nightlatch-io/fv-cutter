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
 * Replaces the short lines of a jagged or faceted outline with a few flowing
 * curves. Corners sharper than `cornerAngle` and long straight sides stay.
 */

import type { Point, Segment, SketchProfile } from '../types/project'
import { fitSmoothRun } from '../import/trace/fitOutline'

export interface SmoothSettings {
  /** How far the new outline may move from the old one, in project units. */
  tolerance: number
  /** Turns sharper than this many degrees stay corners. */
  cornerAngle: number
}

/** A side this many times longer than the one beside it is meant to be straight. */
const LONG_SIDE = 3
/** Corners are looked for after ignoring wobbles this much smaller than the tolerance. */
const WOBBLE = 0.5

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y)

interface Step {
  /** The points this segment adds after its start, ending with its end. */
  points: Point[]
  /** Kept as drawn when nothing beside it is smoothed into it. */
  segment: Segment
}

function stepOf(start: Point, segment: Segment): Step {
  if (segment.type === 'line' || segment.type === 'circle') return { points: [segment.to], segment }
  const count = 8
  if (segment.type === 'bezier') {
    const { control1: b, control2: c, to: d } = segment
    return {
      segment,
      points: Array.from({ length: count }, (_, i) => {
        const t = (i + 1) / count
        const s = 1 - t
        return {
          x: s * s * s * start.x + 3 * s * s * t * b.x + 3 * s * t * t * c.x + t * t * t * d.x,
          y: s * s * s * start.y + 3 * s * s * t * b.y + 3 * s * t * t * c.y + t * t * t * d.y,
        }
      }),
    }
  }
  const { center, to, clockwise } = segment
  const radius = distance(start, center)
  const from = Math.atan2(start.y - center.y, start.x - center.x)
  let sweep = Math.atan2(to.y - center.y, to.x - center.x) - from
  if (clockwise && sweep > 0) sweep -= Math.PI * 2
  if (!clockwise && sweep < 0) sweep += Math.PI * 2
  return {
    segment,
    points: Array.from({ length: count }, (_, i) => (i === count - 1 ? to : {
      x: center.x + Math.cos(from + (sweep * (i + 1)) / count) * radius,
      y: center.y + Math.sin(from + (sweep * (i + 1)) / count) * radius,
    })),
  }
}

/** Indices kept by Ramer-Douglas-Peucker between `first` and `last`. */
function simplify(points: Point[], first: number, last: number, tolerance: number, keep: Set<number>): void {
  const stack: [number, number][] = [[first, last]]
  while (stack.length > 0) {
    const [from, to] = stack.pop()!
    keep.add(from)
    keep.add(to)
    const a = points[from]
    const b = points[to]
    const length = distance(a, b)
    let worst = tolerance
    let split = -1
    for (let i = from + 1; i < to; i += 1) {
      const p = points[i]
      const off = length > 0
        ? Math.abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) / length
        : distance(p, a)
      if (off > worst) {
        worst = off
        split = i
      }
    }
    if (split >= 0) stack.push([from, split], [split, to])
  }
}

function turnAt(before: Point, at: Point, after: Point): number {
  const a = Math.atan2(at.y - before.y, at.x - before.x)
  const b = Math.atan2(after.y - at.y, after.x - at.x)
  const turn = Math.abs(b - a)
  return turn > Math.PI ? Math.PI * 2 - turn : turn
}

export function smoothOutline(profile: SketchProfile, settings: SmoothSettings): SketchProfile {
  if (!(settings.tolerance > 0) || profile.segments.length < 2 || profile.segments.some((segment) => segment.type === 'circle')) return profile
  const steps: Step[] = []
  let current = profile.start
  for (const segment of profile.segments) {
    // Leftover segments with no length would otherwise read as corners.
    if (distance(current, segment.to) > settings.tolerance * 1e-3 || segment.type !== 'line') steps.push(stepOf(current, segment))
    current = segment.to
  }
  if (profile.closed && distance(current, profile.start) > settings.tolerance * 1e-3) {
    steps.push(stepOf(current, { type: 'line', to: { ...profile.start } }))
  }
  if (steps.length < 2) return profile

  const points: Point[] = [profile.start]
  /** Which step leads to each point. */
  const stepAt: number[] = [-1]
  steps.forEach((step, index) => step.points.forEach((point) => {
    points.push(point)
    stepAt.push(index)
  }))
  const last = points.length - 1
  const closed = profile.closed

  // 1. Corners, found on a copy without the small wobbles.
  const kept = new Set<number>()
  if (closed) {
    // Two far apart anchors, since a closed outline has no ends.
    let far = 1
    for (let i = 1; i < last; i += 1) if (distance(points[i], points[0]) > distance(points[far], points[0])) far = i
    simplify(points, 0, far, settings.tolerance * WOBBLE, kept)
    simplify(points, far, last, settings.tolerance * WOBBLE, kept)
  } else {
    simplify(points, 0, last, settings.tolerance * WOBBLE, kept)
  }
  const outline = [...kept].sort((a, b) => a - b)
  if (closed) outline.pop()
  const limit = (settings.cornerAngle * Math.PI) / 180
  const stops = new Set<number>()
  outline.forEach((index, i) => {
    if (!closed && (i === 0 || i === outline.length - 1)) return
    const before = points[outline[(i - 1 + outline.length) % outline.length]]
    const after = points[outline[(i + 1) % outline.length]]
    if (turnAt(before, points[index], after) > limit) stops.add(index)
  })

  // 2. Long straight sides, which also give the curves beside them their direction.
  const straight = new Set<number>()
  steps.forEach((step, index) => {
    if (step.segment.type !== 'line') return
    const end = stepAt.lastIndexOf(index)
    const from = end - 1
    const length = distance(points[from], points[end])
    const neighbour = (at: number, to: number): number | null => {
      if (closed) return distance(points[(at + last) % last], points[(to + last) % last])
      return at < 0 || to > last ? null : distance(points[at], points[to])
    }
    const beside = [neighbour(from - 1, from), neighbour(end, end + 1)].filter((value): value is number => value !== null)
    if (length > settings.tolerance * 4 && beside.length > 0 && beside.every((value) => length > value * LONG_SIDE)) {
      straight.add(from)
      stops.add(from)
      stops.add(end % (closed ? last : last + 1))
    }
  })

  // 3. One run of curves between each pair of stops.
  const ordered = [...stops].sort((a, b) => a - b)
  if (!closed) {
    if (ordered[0] !== 0) ordered.unshift(0)
    if (ordered.at(-1) !== last) ordered.push(last)
  }
  const options = { tolerance: settings.tolerance, cornerAngle: limit, cornerReach: 1, tangentReach: 2 }
  const segments: Segment[] = []
  if (closed && ordered.length === 0) {
    const loop = points.slice(0, last)
    return { start: { ...points[0] }, segments: fitSmoothRun([...loop, loop[0]], options, { loop: true }), closed }
  }
  const origin = ordered[0]
  const pairs = closed
    ? ordered.map((stop, i): [number, number] => [stop, ordered[i + 1] ?? origin + last])
    : ordered.slice(1).map((stop, i): [number, number] => [ordered[i], stop])
  const at = (index: number): Point => points[closed ? index % last : index]
  const direction = (from: number): Point | undefined => {
    const index = closed ? ((from % last) + last) % last : from
    if (!straight.has(index)) return undefined
    const a = at(index)
    const b = at(index + 1)
    const length = distance(a, b)
    return { x: (b.x - a.x) / length, y: (b.y - a.y) / length }
  }
  const softJoin = (index: number, from: number): Point | undefined => {
    // A long side ends in a curve without a corner: carry its direction on.
    const side = direction(from)
    if (!side) return undefined
    const before = at(index - 1 < 0 ? index - 1 + last : index - 1)
    const after = at(index + 1)
    return turnAt(before, at(index), after) <= limit ? side : undefined
  }
  for (const [from, to] of pairs) {
    if (to - from === 1 && steps[stepAt[(from % last) + 1]].segment.type === 'line') {
      segments.push({ type: 'line', to: { ...at(to) } })
      continue
    }
    const single = stepAt[(from % last) + 1]
    if (steps[single].points.length === to - from && stepAt[((to - 1) % last) + 1] === single) {
      segments.push(steps[single].segment)
      continue
    }
    const run = Array.from({ length: to - from + 1 }, (_, i) => ({ ...at(from + i) }))
    const before = closed || from > 0 ? softJoin(from, from - 1) : undefined
    const after = closed || to < last ? softJoin(to, to) : undefined
    segments.push(...fitSmoothRun(run, options, {
      startDir: before,
      endDir: after && { x: -after.x, y: -after.y },
    }))
  }
  return { start: { ...at(origin) }, segments, closed }
}
