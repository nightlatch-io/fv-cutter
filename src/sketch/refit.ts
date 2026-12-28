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


/** Draws an outline anew out of one kind of piece: straight lines, arcs or flowing curves. */

import type { Point, Segment, SketchProfile } from '../types/project'
import { fitSmoothRun } from '../import/trace/fitOutline'
import { pointOnSegment, stepsFor } from './segmentParts'
import { smoothOutline, type SmoothSettings } from './smoothOutline'

export type RefitKind = 'curves' | 'arcs' | 'lines'
export const REFIT_KINDS: readonly RefitKind[] = ['curves', 'arcs', 'lines']

const MAX_SPLITS = 8
const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y)
const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y })
const dot = (a: Point, b: Point): number => a.x * b.x + a.y * b.y
const add = (a: Point, b: Point, by: number): Point => ({ x: a.x + b.x * by, y: a.y + b.y * by })
const unit = (a: Point): Point => {
  const length = Math.hypot(a.x, a.y) || 1
  return { x: a.x / length, y: a.y / length }
}

/** An arc that leaves `from` along `direction` and ends at `to`; a line when it would be straight. */
function arcFrom(from: Point, direction: Point, to: Point): Segment {
  const chord = sub(to, from)
  const normal = { x: -direction.y, y: direction.x }
  const side = dot(chord, normal)
  const square = dot(chord, chord)
  if (Math.abs(side) <= Math.sqrt(square) * 1e-5) return { type: 'line', to }
  const radius = square / (2 * side)
  return { type: 'arc', to, center: add(from, normal, radius), clockwise: radius < 0 }
}

/** Two arcs that meet smoothly and keep the curve's direction at both ends. */
function twoArcs(from: Point, out: Point, to: Point, into: Point): Segment[] {
  const chord = sub(to, from)
  const sum = add(out, into, 1)
  const a = 2 * (1 - dot(out, into))
  const b = dot(chord, sum)
  const c = dot(chord, chord)
  const reach = Math.abs(a) < 1e-9 ? c / (4 * dot(chord, into) || 1e-9) : (-b + Math.sqrt(b * b + a * c)) / a
  if (!(reach > 0) || !Number.isFinite(reach)) return [{ type: 'line', to }]
  const [p, q] = [add(from, out, reach), add(to, into, -reach)]
  const joint = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }
  return [arcFrom(from, out, joint), arcFrom(joint, unit(sub(q, p)), to)]
}

function awayFrom(point: Point, from: Point, segments: readonly Segment[]): number {
  let start = from
  let best = Infinity
  for (const segment of segments) {
    if (segment.type === 'arc') {
      const { center } = segment
      const away = Math.abs(distance(point, center) - distance(start, center))
      const chord = sub(segment.to, start)
      const t = dot(sub(point, start), chord) / (dot(chord, chord) || 1)
      if (t > -0.05 && t < 1.05) best = Math.min(best, away)
    } else {
      const chord = sub(segment.to, start)
      const t = Math.min(1, Math.max(0, dot(sub(point, start), chord) / (dot(chord, chord) || 1)))
      best = Math.min(best, distance(point, add(start, chord, t)))
    }
    start = segment.to
  }
  return best
}

function arcsFor(from: Point, curve: Extract<Segment, { type: 'bezier' }>, tolerance: number, t0 = 0, t1 = 1, split = 0): Segment[] {
  const at = (t: number): Point => pointOnSegment(from, curve, t)
  const h = (t1 - t0) * 1e-3
  const [start, end] = [at(t0), t1 === 1 ? curve.to : at(t1)]
  const arcs = twoArcs(start, unit(sub(at(t0 + h), start)), end, unit(sub(end, at(t1 - h))))
  const fits = [0.1, 0.25, 0.4, 0.5, 0.6, 0.75, 0.9].every((share) => awayFrom(at(t0 + (t1 - t0) * share), start, arcs) <= tolerance)
  if (fits || split >= MAX_SPLITS) return arcs
  const middle = (t0 + t1) / 2
  return [...arcsFor(from, curve, tolerance, t0, middle, split + 1), ...arcsFor(from, curve, tolerance, middle, t1, split + 1)]
}

/** The fewest corners of a polyline that keep it within `tolerance`. */
function thin(points: readonly Point[], tolerance: number): Point[] {
  const keep = new Set([0, points.length - 1])
  const stack: [number, number][] = [[0, points.length - 1]]
  while (stack.length > 0) {
    const [a, b] = stack.pop()!
    const chord = sub(points[b], points[a])
    const square = dot(chord, chord)
    let [worst, split] = [tolerance, -1]
    for (let i = a + 1; i < b; i += 1) {
      const t = square > 0 ? Math.min(1, Math.max(0, dot(sub(points[i], points[a]), chord) / square)) : 0
      const off = distance(points[i], add(points[a], chord, t))
      if (off > worst) [worst, split] = [off, i]
    }
    if (split >= 0) {
      keep.add(split)
      stack.push([a, split], [split, b])
    }
  }
  return [...keep].sort((a, b) => a - b).map((i) => points[i])
}

function asLines(profile: SketchProfile, tolerance: number): SketchProfile {
  const segments: Segment[] = []
  let from = profile.start
  for (const segment of profile.segments) {
    const start = from
    const steps = stepsFor(start, segment, tolerance / 4)
    const points = Array.from({ length: steps + 1 }, (_, i) => (i === steps ? segment.to : pointOnSegment(start, segment, i / steps)))
    // A curve that ends where it began has no chord to measure from.
    const half = steps >> 1
    const kept = distance(start, segment.to) <= tolerance && steps > 3
      ? [...thin(points.slice(0, half + 1), tolerance), ...thin(points.slice(half), tolerance).slice(1)]
      : thin(points, tolerance)
    segments.push(...kept.slice(1).map((to): Segment => ({ type: 'line', to: { ...to } })))
    from = segment.to
  }
  const outline = [profile.start, ...segments.map(({ to }) => to)]
  // Pieces that were already short lines are thinned together, corner to corner.
  const half = outline.length >> 1
  const kept = profile.closed && outline.length > 4
    ? [...thin(outline.slice(0, half + 1), tolerance / 2), ...thin(outline.slice(half), tolerance / 2).slice(1)]
    : thin(outline, tolerance / 2)
  return { start: { ...kept[0] }, segments: kept.slice(1).map((to) => ({ type: 'line', to: { ...to } })), closed: profile.closed }
}

export function refitOutline(profile: SketchProfile, kind: RefitKind, settings: SmoothSettings): SketchProfile {
  if (!(settings.tolerance > 0)) return profile
  if (kind === 'lines') return asLines(profile, settings.tolerance)
  if (kind === 'curves') return smoothOutline(profile, settings)
  const smooth = smoothOutline(profile, { ...settings, tolerance: settings.tolerance / 2 })
  let from = smooth.start
  const segments = smooth.segments.flatMap((segment) => {
    const start = from
    from = segment.to
    return segment.type === 'bezier' ? arcsFor(start, segment, settings.tolerance / 2) : [segment]
  })
  return { ...smooth, segments }
}

/** A line drawn by hand, without the shake. Ends that nearly meet close it. */
export function freehandOutline(points: readonly Point[], tolerance: number, closeWithin: number): SketchProfile | null {
  const spaced = points.filter((p, i) => i === 0 || distance(p, points[i - 1]) > tolerance * 0.05)
  if (spaced.length < 2) return null
  const length = spaced.slice(1).reduce((sum, p, i) => sum + distance(p, spaced[i]), 0)
  const last = spaced[spaced.length - 1]
  const closed = length > closeWithin * 4 && distance(spaced[0], last) <= closeWithin
  const run = closed ? [...spaced.slice(0, distance(spaced[0], last) < tolerance ? -1 : undefined), spaced[0]] : spaced
  const options = { tolerance, cornerAngle: Math.PI / 3, cornerReach: 1, tangentReach: 3 }
  const segments = run.length < 3 ? [{ type: 'line' as const, to: run[run.length - 1] }] : fitSmoothRun(run.map((p) => ({ ...p })), options, { loop: closed })
  return { start: { ...run[0] }, segments, closed }
}
