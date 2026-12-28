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
 * Distortions kept with a text. Each remembers where the text's frame was when
 * it was made: the letters are laid back there, bent, and carried to where the
 * frame is now. Moved, turned, resized and retyped text so keeps its shape.
 */

import type { Point, SketchProfile, TextReshape } from '../types/project'
import { cloneProfile, transformProfile } from '../geometry/profile'
import { envelopeMap, lineMap, mapProfile, type PointMap } from '../sketch/distort'
import { smoothOutline } from '../sketch/smoothOutline'

type Frame = [Point, Point, Point]

const EPSILON = 1e-12

/** The corners a reshape is measured from, out of a frame's four. */
export function reshapeFrame(vertices: readonly Point[]): Frame | null {
  if (vertices.length < 4) return null
  const [origin, across, , down] = vertices
  const area = (across.x - origin.x) * (down.y - origin.y) - (across.y - origin.y) * (down.x - origin.x)
  return Math.abs(area) < EPSILON ? null : [{ ...origin }, { ...across }, { ...down }]
}

/** Carries points from one frame to another. */
function between(from: Frame, to: Frame): PointMap {
  const [a, b, c] = from
  const [ux, uy, vx, vy] = [b.x - a.x, b.y - a.y, c.x - a.x, c.y - a.y]
  const det = ux * vy - uy * vx
  return (point) => {
    const [dx, dy] = [point.x - a.x, point.y - a.y]
    const u = (dx * vy - dy * vx) / det
    const v = (dy * ux - dx * uy) / det
    return {
      x: to[0].x + (to[1].x - to[0].x) * u + (to[2].x - to[0].x) * v,
      y: to[0].y + (to[1].y - to[0].y) * u + (to[2].y - to[0].y) * v,
    }
  }
}

function shrunk([origin, across, down]: Frame, by: { x: number; y: number }): Frame {
  const share = (to: Point, k: number): Point => ({ x: origin.x + (to.x - origin.x) / k, y: origin.y + (to.y - origin.y) / k })
  return [origin, share(across, by.x), share(down, by.y)]
}

function applyOne(profile: SketchProfile, reshape: TextReshape): SketchProfile {
  if (reshape.kind === 'smooth') return smoothOutline(profile, reshape)
  const map = reshape.kind === 'envelope' ? envelopeMap(reshape.box, reshape.envelope) : lineMap(reshape.box, reshape.lines)
  return map ? mapProfile(profile, map, reshape.tolerance) : profile
}

/** Puts outlines drawn in `vertices`, the text's frame as it is now, through the text's distortions. */
export function applyTextReshapes(profiles: readonly SketchProfile[], reshapes: readonly TextReshape[], vertices: readonly Point[]): SketchProfile[] {
  const now = reshapeFrame(vertices)
  if (!now) return [...profiles]
  return reshapes.reduce<SketchProfile[]>((current, reshape) => {
    const into = between(now, reshape.frame)
    const back = between(reshape.frame, reshape.grown ? shrunk(now, reshape.grown) : now)
    return current.map((profile) => transformProfile(applyOne(transformProfile(profile, into), reshape), back))
  }, profiles.map(cloneProfile))
}

/** Retyping changed the frame: letters that sit on drawn lines stay on them. */
export function regrowReshapes(reshapes: readonly TextReshape[], before: readonly Point[], after: readonly Point[]): TextReshape[] {
  const length = (a: Point, b: Point): number => Math.hypot(b.x - a.x, b.y - a.y)
  if (before.length < 4 || after.length < 4) return [...reshapes]
  const x = length(after[0], after[1]) / length(before[0], before[1])
  const y = length(after[0], after[3]) / length(before[0], before[3])
  if (!(x > 0) || !(y > 0) || !Number.isFinite(x) || !Number.isFinite(y)) return [...reshapes]
  return reshapes.map((reshape) => (
    reshape.kind === 'lines' ? { ...reshape, grown: { x: (reshape.grown?.x ?? 1) * x, y: (reshape.grown?.y ?? 1) * y } } : reshape
  ))
}

/** The same distortion in a drawing scaled by `scale`. */
export function scaleReshape(reshape: TextReshape, scale: number): TextReshape {
  const point = ({ x, y }: Point): Point => ({ x: x * scale, y: y * scale })
  const pair = ([a, b]: [Point, Point]): [Point, Point] => [point(a), point(b)]
  const base = { ...reshape, frame: reshape.frame.map(point) as Frame, tolerance: reshape.tolerance * scale }
  if (base.kind === 'smooth') return base
  const box = { minX: base.box.minX * scale, maxX: base.box.maxX * scale, minY: base.box.minY * scale, maxY: base.box.maxY * scale }
  if (base.kind === 'lines') return { ...base, box, lines: base.lines.map((line) => transformProfile(line, point)) }
  const { corners, sides } = base.envelope
  return {
    ...base,
    box,
    envelope: {
      corners: corners.map(point) as typeof corners,
      sides: { top: pair(sides.top), right: pair(sides.right), bottom: pair(sides.bottom), left: pair(sides.left) },
    },
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isPoint = (value: unknown): boolean => isRecord(value) && isNumber(value.x) && isNumber(value.y)
const isPoints = (value: unknown, count: number): boolean => Array.isArray(value) && value.length === count && value.every(isPoint)

function isProfile(value: unknown): boolean {
  if (!isRecord(value) || !isPoint(value.start) || typeof value.closed !== 'boolean' || !Array.isArray(value.segments)) return false
  return value.segments.every((segment: unknown) => {
    if (!isRecord(segment) || !isPoint(segment.to)) return false
    if (segment.type === 'bezier') return isPoint(segment.control1) && isPoint(segment.control2)
    return segment.type === 'line' || ((segment.type === 'arc' || segment.type === 'circle') && isPoint(segment.center) && typeof segment.clockwise === 'boolean')
  })
}

function isReshape(value: unknown): value is TextReshape {
  if (!isRecord(value) || !isPoints(value.frame, 3) || !isNumber(value.tolerance) || value.tolerance <= 0) return false
  if (value.grown !== undefined && !(isRecord(value.grown) && isNumber(value.grown.x) && value.grown.x > 0 && isNumber(value.grown.y) && value.grown.y > 0)) return false
  if (value.kind === 'smooth') return isNumber(value.cornerAngle)
  const { box } = value
  if (!isRecord(box) || !['minX', 'minY', 'maxX', 'maxY'].every((key) => isNumber(box[key]))) return false
  if (value.kind === 'lines') return Array.isArray(value.lines) && value.lines.length > 0 && value.lines.every(isProfile)
  const { envelope } = value
  if (value.kind !== 'envelope' || !isRecord(envelope) || !isPoints(envelope.corners, 4) || !isRecord(envelope.sides)) return false
  const { sides } = envelope
  return ['top', 'right', 'bottom', 'left'].every((side) => isPoints(sides[side], 2))
}

/** Distortions as a file carries them; damaged ones are dropped. */
export function normalizeTextReshapes(value: unknown): TextReshape[] | undefined {
  const usable = Array.isArray(value) ? value.filter(isReshape).filter(({ frame: [a, b, c] }) => reshapeFrame([a, b, a, c])) : []
  return usable.length > 0 ? usable : undefined
}
