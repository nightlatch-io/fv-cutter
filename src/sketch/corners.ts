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
 * Works on every corner of an outline at once: rounds, scoops or cuts them, or
 * adds the relief a round bit needs so that a square part fits (dog-bone and
 * T-bone).
 */

import type { Point, Segment, SketchProfile } from '../types/project'
import { arcSweep, enclosedArea } from './segmentParts'

export type CornerStyle = 'round' | 'scoop' | 'chamfer' | 'dogbone' | 'tbone'
export const CORNER_STYLES: readonly CornerStyle[] = ['round', 'scoop', 'chamfer', 'dogbone', 'tbone']

export interface CornerSettings {
  style: CornerStyle
  /** Radius of the rounding or of the bit; for a chamfer, the length taken off each side. */
  size: number
  /** Corners that point out of the shape, into it, or both. An open line only has one kind. */
  which: 'outer' | 'inner' | 'all'
}

interface Corner {
  from: Point
  to: Point
  segments: Segment[]
}

const STRAIGHT = (2 * Math.PI) / 180
const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y)
const along = (from: Point, direction: Point, length: number): Point => ({ x: from.x + direction.x * length, y: from.y + direction.y * length })
const unit = (a: Point, b: Point): Point => {
  const length = distance(a, b) || 1
  return { x: (b.x - a.x) / length, y: (b.y - a.y) / length }
}

/** The arc round `center` whose middle is on the side of `towards`. */
function arcThrough(from: Point, to: Point, center: Point, towards: Point): Segment {
  const turn = { type: 'arc' as const, to, center, clockwise: false }
  const middle = Math.atan2(from.y - center.y, from.x - center.x) + arcSweep(from, turn) / 2
  const reaches = Math.cos(middle) * (towards.x - center.x) + Math.sin(middle) * (towards.y - center.y) > 0
  return reaches ? turn : { ...turn, clockwise: true }
}

/** What replaces a corner at `at` between two straight sides, or null when a side is too short for it. */
function shapeCorner(at: Point, before: Point, after: Point, room: [number, number], { style, size }: CornerSettings): Corner | null {
  const u = unit(at, before)
  const v = unit(at, after)
  const angle = Math.acos(Math.min(1, Math.max(-1, u.x * v.x + u.y * v.y)))
  if (angle > Math.PI - STRAIGHT || angle < STRAIGHT) return null
  const middle = unit({ x: 0, y: 0 }, { x: u.x + v.x, y: u.y + v.y })
  const fits = (a: number, b = a): boolean => a <= room[0] + 1e-9 && b <= room[1] + 1e-9
  if (style === 'tbone') {
    // The bit runs on along the longer side, which keeps the opening on the short one.
    const onFirst = room[0] >= room[1]
    if (!(onFirst ? fits(size * 2, 0) : fits(0, size * 2))) return null
    const side = onFirst ? u : v
    const other = onFirst ? v : u
    const center = along(at, side, size)
    const far = along(at, side, size * 2)
    const outward = { x: center.x - other.x, y: center.y - other.y }
    return onFirst
      ? { from: far, to: at, segments: [arcThrough(far, at, center, outward)] }
      : { from: at, to: far, segments: [arcThrough(at, far, center, outward)] }
  }
  const reach = style === 'round' ? size / Math.tan(angle / 2) : style === 'dogbone' ? 2 * size * Math.cos(angle / 2) : size
  if (!fits(reach)) return null
  const from = along(at, u, reach)
  const to = along(at, v, reach)
  if (style === 'chamfer') return { from, to, segments: [{ type: 'line', to }] }
  if (style === 'scoop') return { from, to, segments: [arcThrough(from, to, at, along(at, middle, 1))] }
  if (style === 'dogbone') return { from, to, segments: [arcThrough(from, to, along(at, middle, size), at)] }
  return { from, to, segments: [arcThrough(from, to, along(at, middle, size / Math.sin(angle / 2)), at)] }
}

/** The outline with its corners between straight sides worked on, and how many there were. */
export function shapeCorners(profile: SketchProfile, settings: CornerSettings): { profile: SketchProfile; changed: number; skipped: number } {
  const unchanged = { profile, changed: 0, skipped: 0 }
  if (!(settings.size > 0) || profile.segments.length < 2) return unchanged
  // A closed outline may leave its last side to be drawn by "closed".
  const last = profile.segments[profile.segments.length - 1].to
  const segments: Segment[] = profile.closed && distance(last, profile.start) > 1e-9
    ? [...profile.segments, { type: 'line', to: profile.start }]
    : profile.segments
  const count = segments.length
  const start = (index: number): Point => (index === 0 ? profile.start : segments[index - 1].to)
  const sense = Math.sign(enclosedArea(profile))
  const corners = new Map<number, Corner>()
  let skipped = 0
  for (let next = profile.closed ? 0 : 1; next < count; next += 1) {
    const previous = (next - 1 + count) % count
    if (segments[previous].type !== 'line' || segments[next].type !== 'line') continue
    const [before, at, after] = [start(previous), start(next), segments[next].to]
    const cross = (at.x - before.x) * (after.y - at.y) - (at.y - before.y) * (after.x - at.x)
    if (cross === 0 || (profile.closed && settings.which !== 'all' && (settings.which === 'outer') !== (Math.sign(cross) === sense))) continue
    // A side is shared by its two corners; an open line's end leaves all of it.
    const share = (index: number): number => {
      const free = !profile.closed && (index === 0 || index === count - 1)
      return distance(start(index), segments[index].to) * (free ? 1 : 0.5)
    }
    const corner = shapeCorner(at, before, after, [share(previous), share(next)], settings)
    if (corner) corners.set(next, corner)
    else skipped += 1
  }
  if (corners.size === 0) return { ...unchanged, skipped }
  const out: Segment[] = []
  const origin = corners.get(0)?.to ?? profile.start
  let current = origin
  segments.forEach((segment, index) => {
    const ahead = corners.get((index + 1) % count)
    const corner = index === count - 1 && !profile.closed ? undefined : ahead
    const to = corner?.from ?? segment.to
    if (segment.type !== 'line' || distance(current, to) > 1e-9) out.push({ ...segment, to })
    if (corner) out.push(...corner.segments)
    current = corner?.to ?? segment.to
  })
  return { profile: { start: origin, segments: out, closed: profile.closed }, changed: corners.size, skipped }
}
