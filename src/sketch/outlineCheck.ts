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
 * Finds outlines that would cut badly or not at all: gaps, outlines that cross
 * themselves or each other, doubles that would be cut twice, and leftover
 * specks. All but open lines and lines that cross can be repaired without a
 * decision from the user.
 */

import { getProfileBounds, sampleProfilePoints, type Point, type Segment, type SketchProfile } from '../types/project'
import { reverseOpenProfile } from '../store/helpers/profileEdit'
import { joinArea } from './outlineArea'
import { enclosedArea } from './segmentParts'

export interface CheckedOutline {
  id: string
  profile: SketchProfile
  /** False for text and generated shapes, whose outline is not stored and cannot be repaired. */
  editable: boolean
  /** Outlines that differ in this are never doubles of each other. */
  role: string
}

export type OutlineIssueKind = 'gap' | 'open' | 'crossing' | 'overlap' | 'double' | 'speck'

export interface OutlineIssue {
  kind: OutlineIssueKind
  /** The outlines concerned; for a double, the one to keep comes first. */
  ids: string[]
  /** Where to look. */
  at: Point
  /** Width of a gap. */
  size?: number
  fixable: boolean
}

export interface OutlineRepair {
  changed: Map<string, SketchProfile>
  /** An outline that is gone and the one that took its place. */
  removed: Map<string, string | null>
  /** Further outlines an outline came apart into; `hole` when it is an opening in the first. */
  added: Map<string, { profile: SketchProfile; hole: boolean }[]>
}

/** Ends this close already touch as far as the machine is concerned. */
const TOUCHING = 1e-6

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y)
const endOf = (profile: SketchProfile): Point => profile.segments.at(-1)?.to ?? profile.start

/** Where two edges cross in their insides; touching ends do not count. */
function crossingOf(a: Point, b: Point, c: Point, d: Point): Point | null {
  const [rx, ry, sx, sy] = [b.x - a.x, b.y - a.y, d.x - c.x, d.y - c.y]
  const det = rx * sy - ry * sx
  if (Math.abs(det) < 1e-12) return null
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / det
  const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / det
  const inside = 1e-6
  return t > inside && t < 1 - inside && u > inside && u < 1 - inside ? { x: a.x + rx * t, y: a.y + ry * t } : null
}

interface Edge {
  from: Point
  to: Point
  minX: number
  maxX: number
  owner: number
}

function edgesOf(points: readonly Point[], owner = 0): Edge[] {
  return points.slice(1).map((to, i) => ({ from: points[i], to, minX: Math.min(points[i].x, to.x), maxX: Math.max(points[i].x, to.x), owner }))
}

/** Pairs of outlines that cross each other, with one place for each. */
function findOverlaps(outlines: readonly CheckedOutline[]): OutlineIssue[] {
  const boxes = outlines.map(({ profile }) => getProfileBounds(profile))
  const near = outlines.map((_, i) => boxes.some((box, j) => (
    i !== j && box.minX < boxes[i].maxX && box.maxX > boxes[i].minX && box.minY < boxes[i].maxY && box.maxY > boxes[i].minY
  )))
  const edges = outlines.flatMap(({ profile }, i) => (near[i] ? edgesOf(sampleProfilePoints(profile, 24), i) : [])).sort((a, b) => a.minX - b.minX)
  const found = new Set<number>()
  const issues: OutlineIssue[] = []
  let active: Edge[] = []
  for (const edge of edges) {
    active = active.filter((other) => other.maxX >= edge.minX)
    for (const other of active) {
      if (other.owner === edge.owner || outlines[other.owner].id === outlines[edge.owner].id) continue
      const [first, second] = [Math.min(other.owner, edge.owner), Math.max(other.owner, edge.owner)]
      const pair = first * outlines.length + second
      if (found.has(pair)) continue
      const at = crossingOf(edge.from, edge.to, other.from, other.to)
      if (!at) continue
      found.add(pair)
      issues.push({ kind: 'overlap', ids: [outlines[first].id, outlines[second].id], at, fixable: false })
    }
    active.push(edge)
  }
  return issues
}

export function findCrossing(profile: SketchProfile): Point | null {
  const edges = edgesOf(sampleProfilePoints(profile, 24)).sort((a, b) => a.minX - b.minX)
  let active: typeof edges = []
  for (const edge of edges) {
    active = active.filter((other) => other.maxX >= edge.minX)
    for (const other of active) {
      const at = crossingOf(edge.from, edge.to, other.from, other.to)
      if (at) return at
    }
    active.push(edge)
  }
  return null
}

function hasSpeck(profile: SketchProfile, size: number): Point | null {
  if (profile.segments.length < 2) return null
  let current = profile.start
  for (const segment of profile.segments) {
    if (segment.type !== 'circle' && isSpeck(current, segment, size)) return current
    current = segment.to
  }
  return null
}

function isSpeck(from: Point, segment: Segment, size: number): boolean {
  if (distance(from, segment.to) > size) return false
  if (segment.type === 'line') return true
  // A curve that comes back to where it began is a loop, not a speck.
  return segment.type === 'bezier' && distance(from, segment.control1) <= size && distance(from, segment.control2) <= size
}

function withoutSpecks(profile: SketchProfile, size: number): SketchProfile {
  const segments: Segment[] = []
  let current = profile.start
  for (const segment of profile.segments) {
    if (isSpeck(current, segment, size)) continue
    segments.push(segment)
    current = segment.to
  }
  if (segments.length === 0) return profile
  const last = segments[segments.length - 1]
  // The dropped pieces were at the end: the outline still ends where it did.
  if (distance(last.to, endOf(profile)) > 0 && (last.type === 'line' || last.type === 'bezier')) {
    segments[segments.length - 1] = { ...last, to: { ...endOf(profile) } }
  }
  return { ...profile, segments }
}

/** True when every sample of `a` lies on `b`; checked both ways by the caller. */
function liesOn(a: Point[], b: Point[], tolerance: number): boolean {
  return a.every((p) => {
    for (let i = 1; i < b.length; i += 1) {
      const [from, to] = [b[i - 1], b[i]]
      const [dx, dy] = [to.x - from.x, to.y - from.y]
      const length = dx * dx + dy * dy
      const t = length > 0 ? Math.min(1, Math.max(0, ((p.x - from.x) * dx + (p.y - from.y) * dy) / length)) : 0
      if (Math.hypot(p.x - from.x - dx * t, p.y - from.y - dy * t) <= tolerance) return true
    }
    return false
  })
}

function findDoubles(outlines: readonly CheckedOutline[], tolerance: number): OutlineIssue[] {
  const entries = outlines.map((outline) => ({ outline, box: getProfileBounds(outline.profile) }))
    .sort((a, b) => a.box.minX - b.box.minX)
  const order = new Map(outlines.map((outline, i) => [outline.id, i]))
  const samples = new Map<string, Point[]>()
  const pointsOf = (outline: CheckedOutline): Point[] => {
    const found = samples.get(outline.id) ?? sampleProfilePoints(outline.profile, 24)
    samples.set(outline.id, found)
    return found
  }
  const gone = new Set<string>()
  const issues: OutlineIssue[] = []
  entries.forEach(({ outline, box }, i) => {
    for (let j = i + 1; j < entries.length && entries[j].box.minX - box.minX <= tolerance; j += 1) {
      const other = entries[j]
      if (gone.has(outline.id)) return
      if (gone.has(other.outline.id) || other.outline.role !== outline.role || other.outline.profile.closed !== outline.profile.closed) continue
      if (Math.abs(other.box.maxX - box.maxX) > tolerance || Math.abs(other.box.minY - box.minY) > tolerance || Math.abs(other.box.maxY - box.maxY) > tolerance) continue
      const [a, b] = [pointsOf(outline), pointsOf(other.outline)]
      if (!liesOn(a, b, tolerance) || !liesOn(b, a, tolerance)) continue
      const [keep, drop] = order.get(outline.id)! < order.get(other.outline.id)! ? [outline, other.outline] : [other.outline, outline]
      gone.add(drop.id)
      issues.push({ kind: 'double', ids: [keep.id, drop.id], at: keep.profile.start, fixable: true })
    }
  })
  return issues
}

interface End {
  id: string
  role: string
  at: Point
}

/** Pairs of open ends no further apart than `maxGap`, closest first, each end used once. */
function pairEnds(open: readonly CheckedOutline[], maxGap: number): { a: End; b: End; size: number }[] {
  const ends = open.flatMap(({ id, role, profile }): End[] => [{ id, role, at: profile.start }, { id, role, at: endOf(profile) }])
    .sort((a, b) => a.at.x - b.at.x)
  const candidates: { a: End; b: End; size: number }[] = []
  ends.forEach((a, i) => {
    for (let j = i + 1; j < ends.length && ends[j].at.x - a.at.x <= maxGap; j += 1) {
      const size = distance(a.at, ends[j].at)
      if (size <= maxGap && a.role === ends[j].role) candidates.push({ a, b: ends[j], size })
    }
  })
  const used = new Set<End>()
  return candidates.sort((p, q) => p.size - q.size).filter(({ a, b }) => {
    if (used.has(a) || used.has(b)) return false
    used.add(a)
    used.add(b)
    return true
  })
}

export interface CheckSettings {
  /** Open ends this close together are meant to meet. */
  maxGap: number
  /** Doubles and specks are judged with this. */
  tolerance: number
  /** Size of a millimetre in the drawing's units. Absent is 1. */
  scale?: number
  /** Also names outlines that cross each other, which is often meant. */
  overlaps?: boolean
}

export function checkOutlines(outlines: readonly CheckedOutline[], settings: CheckSettings): OutlineIssue[] {
  const issues = findDoubles(outlines, settings.tolerance)
  const doubled = new Set(issues.map((issue) => issue.ids[1]))
  const rest = outlines.filter((outline) => outline.editable && !doubled.has(outline.id))
  const open = rest.filter(({ profile }) => !profile.closed && profile.segments.length > 0)
  const paired = pairEnds(open, settings.maxGap)
    // A single short line's own two ends are not a gap.
    .filter(({ a, b }) => a.id !== b.id || (open.find(({ id }) => id === a.id)?.profile.segments.length ?? 0) > 1)
  const meeting = new Set<string>()
  for (const { a, b, size } of paired) {
    meeting.add(a.id).add(b.id)
    issues.push({
      kind: 'gap', ids: a.id === b.id ? [a.id] : [a.id, b.id], size: size <= TOUCHING ? 0 : size, fixable: true,
      at: { x: (a.at.x + b.at.x) / 2, y: (a.at.y + b.at.y) / 2 },
    })
  }
  for (const { id, profile } of open) {
    if (!meeting.has(id)) issues.push({ kind: 'open', ids: [id], at: endOf(profile), fixable: false })
  }
  for (const { id, profile } of rest) {
    const speck = hasSpeck(profile, settings.tolerance)
    if (speck) issues.push({ kind: 'speck', ids: [id], at: speck, fixable: true })
    const crossing = findCrossing(profile)
    if (crossing) issues.push({ kind: 'crossing', ids: [id], at: crossing, fixable: profile.closed })
  }
  if (settings.overlaps) issues.push(...findOverlaps(outlines.filter(({ id }) => !doubled.has(id))))
  return issues
}

/** `a` then `b`, with the gap between them split evenly. */
function joinOutlines(a: SketchProfile, b: SketchProfile): SketchProfile {
  const segments = [...a.segments]
  if (distance(endOf(a), b.start) > TOUCHING) segments.push({ type: 'line', to: { ...b.start } })
  return { start: a.start, segments: [...segments, ...b.segments], closed: false }
}

function closeOutline(profile: SketchProfile): SketchProfile {
  const segments = [...profile.segments]
  const last = segments[segments.length - 1]
  if (distance(last.to, profile.start) <= TOUCHING) segments[segments.length - 1] = { ...last, to: { ...profile.start } }
  else segments.push({ type: 'line', to: { ...profile.start } })
  return { ...profile, segments, closed: true }
}

/** The outlines of a cut or joined area, the largest first. Openings run the other way round. */
export function sortPieces(outlines: readonly SketchProfile[]): { profile: SketchProfile; hole: boolean }[] {
  const pieces = outlines.map((profile) => ({ profile, area: profile.closed ? enclosedArea(profile) : 0 }))
    .sort((a, b) => Math.abs(b.area) - Math.abs(a.area))
  return pieces.map(({ profile, area }) => ({ profile, hole: area * pieces[0].area < 0 }))
}

/** Repairs the given issues, which must come from `checkOutlines` on the same outlines. */
export function repairOutlines(outlines: readonly CheckedOutline[], issues: readonly OutlineIssue[], settings: CheckSettings): OutlineRepair {
  const profiles = new Map(outlines.map(({ id, profile }) => [id, profile]))
  const changed = new Map<string, SketchProfile>()
  const removed = new Map<string, string | null>()
  const added: OutlineRepair['added'] = new Map()
  const change = (id: string, profile: SketchProfile): void => {
    profiles.set(id, profile)
    changed.set(id, profile)
  }
  for (const issue of issues) {
    if (issue.kind === 'double') removed.set(issue.ids[1], issue.ids[0])
    if (issue.kind === 'speck') change(issue.ids[0], withoutSpecks(profiles.get(issue.ids[0])!, settings.tolerance))
  }
  const current = (id: string): string => {
    let at = id
    while (removed.has(at)) at = removed.get(at)!
    return at
  }
  for (const issue of issues) {
    if (issue.kind !== 'gap') continue
    const first = current(issue.ids[0])
    const second = current(issue.ids[1] ?? issue.ids[0])
    const a = profiles.get(first)!
    if (first === second) {
      if (!a.closed) change(first, closeOutline(a))
      continue
    }
    const b = profiles.get(second)!
    if (a.closed || b.closed) continue
    // Join at whichever ends are at the marked place.
    const flipA = distance(a.start, issue.at) < distance(endOf(a), issue.at)
    const flipB = distance(endOf(b), issue.at) < distance(b.start, issue.at)
    change(first, joinOutlines(flipA ? reverseOpenProfile(a) : a, flipB ? reverseOpenProfile(b) : b))
    changed.delete(second)
    removed.set(second, first)
  }
  // After the gaps: an outline that was just closed may cross itself too.
  for (const issue of issues) {
    if (issue.kind !== 'crossing') continue
    const id = current(issue.ids[0])
    const profile = profiles.get(id)!
    if (!profile.closed || added.has(id)) continue
    const [first, ...others] = sortPieces(joinArea({ outlines: [profile], evenOdd: false }, settings.scale ?? 1))
    if (!first) continue
    change(id, first.profile)
    if (others.length > 0) added.set(id, others)
  }
  return { changed, removed, added }
}
