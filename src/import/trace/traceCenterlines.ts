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
 * Traces drawn strokes into single lines. The marked area is thinned to a
 * skeleton one sample wide, its forks and stubs are cleaned up, and pieces that
 * carry straight on through a crossing are joined into one stroke again.
 */

import type { Point, SketchProfile } from '../../types/project'
import { transformProfile } from '../normalize'
import { fitClosedOutline, fitOpenLine } from './fitOutline'
import { inkRidges } from './inkRidges'
import {
  MAX_TRACED_SHAPES,
  clampSmoothing,
  fitOptions,
  hasUsableSize,
  markLevels,
  paddedLevels,
  sampleSize,
  type TraceImage,
  type TraceResult,
  type TraceSettings,
} from './traceImage'

export interface CenterlineSettings extends TraceSettings {
  /** Find strokes by their shape rather than their darkness, for blurred, faint or uneven ones. */
  soft?: boolean
}

const between = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y)

/** Neighbour bits run clockwise from the right; even bits share an edge with the sample. */
function neighbourOffsets(width: number): number[] {
  return [1, width + 1, width, width - 1, -1, -width - 1, -width, -width + 1]
}

/** For every neighbourhood: removing the sample neither splits nor opens anything, nor shortens an end. */
const REMOVABLE = Uint8Array.from({ length: 256 }, (_, bits) => {
  const set = (k: number): number => (bits >> (k & 7)) & 1
  let count = 0
  let parts = 0
  for (let k = 0; k < 8; k += 1) count += set(k)
  for (const k of [0, 2, 4, 6]) if (!set(k) && (set(k + 1) || set(k + 2))) parts += 1
  return parts === 1 && count > 1 ? 1 : 0
})

/** Thins the mask in place to lines one sample wide. The mask's border must be empty. */
function thin(mask: Uint8Array, width: number): void {
  const offsets = neighbourOffsets(width)
  const bits = (i: number): number => {
    let value = 0
    for (let k = 0; k < 8; k += 1) value |= mask[i + offsets[k]] << k
    return value
  }
  // Only samples whose surroundings changed are looked at again, once per side.
  const looks = new Uint8Array(mask.length)
  let active: number[] = []
  for (let i = 0; i < mask.length; i += 1) {
    if (mask[i] && bits(i) !== 255) {
      looks[i] = 4
      active.push(i)
    }
  }
  while (active.length > 0) {
    for (const side of [6, 2, 0, 4]) {
      const outer = active.filter((i) => mask[i] && !mask[i + offsets[side]] && REMOVABLE[bits(i)])
      const touched: number[] = []
      for (const i of outer) {
        // Looked at once more, because its neighbours may just have gone.
        if (!REMOVABLE[bits(i)]) continue
        mask[i] = 0
        for (const offset of offsets) if (mask[i + offset]) touched.push(i + offset)
      }
      for (const i of active) looks[i] -= 1
      const next = active.filter((i) => mask[i] && looks[i] > 0)
      const listed = new Set<number>()
      for (const i of touched) {
        if (!mask[i]) continue
        if (looks[i] === 0 && !listed.has(i)) {
          listed.add(i)
          next.push(i)
        }
        if (listed.has(i)) continue
        looks[i] = 4
      }
      for (const i of listed) looks[i] = 4
      active = next
    }
  }
}

/** How far below the cutoff a stroke may fade, as a share of the cutoff. */
const FADED = 0.7
/** The same for strokes found by their crest, which nothing but another stroke leads on to. */
const FADED_CREST = 0.5
/** A faded sample this much weaker than what is beside it is the stroke's soft edge, not its middle. */
const SOFT_EDGE = 0.6
/** Growing by more than this share of what is clearly marked means it is running into the paper's grain. */
const MOST_FADED = 0.35

/**
 * Marks what is above the cutoff, and goes on along strokes that fade below it.
 * A pen or chalk line pressed lighter for a moment stays one line that way,
 * while faint marks that no clear stroke leads to are still left out.
 */
function markStrokes(levels: Float32Array, cols: number, threshold: number, faded = FADED, mostFaded = MOST_FADED): Uint8Array {
  const clear = Uint8Array.from(levels, (level) => (level > threshold ? 1 : 0))
  const mask = clear.slice()
  const rows = levels.length / cols
  const strongestNear = (at: number): number => {
    const x = at % cols
    const y = (at - x) / cols
    let strongest = 0
    for (let v = Math.max(0, y - 2); v <= Math.min(rows - 1, y + 2); v += 1) {
      for (let u = Math.max(0, x - 2); u <= Math.min(cols - 1, x + 2); u += 1) strongest = Math.max(strongest, levels[v * cols + u])
    }
    return strongest
  }
  const offsets = neighbourOffsets(cols)
  const reached: number[] = []
  for (let i = 0; i < mask.length; i += 1) if (mask[i]) reached.push(i)
  let room = reached.length * mostFaded
  while (reached.length > 0) {
    const from = reached.pop()!
    for (const offset of offsets) {
      const i = from + offset
      // The border is empty, so a marked sample always has all its neighbours.
      if (mask[i] || levels[i] <= threshold * faded || levels[i] <= strongestNear(i) * SOFT_EDGE) continue
      room -= 1
      if (room < 0) return clear
      mask[i] = 1
      reached.push(i)
    }
  }
  return mask
}

/** Distance from every marked sample to the nearest unmarked one, within a few percent. */
function depths(mask: Uint8Array, width: number): Float32Array {
  const depth = new Float32Array(mask.length)
  const step = (i: number, near: number[], far: number[]): void => {
    if (!mask[i]) return
    let best = depth[i] || Infinity
    for (const offset of near) best = Math.min(best, depth[i + offset] + 0.955)
    for (const offset of far) best = Math.min(best, depth[i + offset] + 1.369)
    depth[i] = best
  }
  for (let i = width; i < mask.length - width; i += 1) step(i, [-1, -width], [-width - 1, -width + 1])
  for (let i = mask.length - width - 1; i >= width; i -= 1) step(i, [1, width], [width - 1, width + 1])
  return depth
}

interface Junction {
  at: Point
  /** Half the width of the drawn stroke here. */
  half: number
  /** Every fork joined into this one, where it was. */
  forks: Point[]
}

/** A piece of skeleton between two junctions or ends. */
interface Piece {
  points: Point[]
  length: number
  ends: [number, number]
}

interface Skeleton {
  junctions: Junction[]
  pieces: Piece[]
  loops: Point[][]
}

function lengthOf(points: Point[]): number {
  let length = 0
  for (let i = 1; i < points.length; i += 1) length += between(points[i - 1], points[i])
  return length
}

function readSkeleton(mask: Uint8Array, depth: Float32Array, width: number): Skeleton {
  const offsets = neighbourOffsets(width)
  const place = (i: number): Point => ({ x: (i % width) - 0.5, y: Math.floor(i / width) - 0.5 })
  /** Directions that lead on; a diagonal does not count where a straight step goes the same way. */
  const ways = (i: number): number[] => {
    const out: number[] = []
    for (let k = 0; k < 8; k += 1) {
      if (!mask[i + offsets[k]]) continue
      if ((k & 1) === 1 && (mask[i + offsets[k - 1]] || mask[i + offsets[(k + 1) & 7]])) continue
      out.push(k)
    }
    return out
  }
  const junctions: Junction[] = []
  const pieces: Piece[] = []
  const loops: Point[][] = []
  const index = new Map<number, number>()
  const samples: number[] = []
  for (let i = 0; i < mask.length; i += 1) {
    if (!mask[i]) continue
    samples.push(i)
    if (ways(i).length === 2) continue
    index.set(i, junctions.length)
    junctions.push({ at: place(i), half: depth[i], forks: [place(i)] })
  }
  const walked = new Set<number>()
  const seen = new Uint8Array(mask.length)
  const walk = (start: number, way: number): number[] => {
    const path = [start]
    let at = start
    let direction = way
    for (;;) {
      walked.add(at * 8 + direction)
      at += offsets[direction]
      walked.add(at * 8 + ((direction + 4) & 7))
      seen[at] = 1
      path.push(at)
      if (index.has(at) || at === start) return path
      const back = (direction + 4) & 7
      direction = ways(at).find((k) => k !== back) ?? back
    }
  }
  for (const [start, a] of index) {
    for (const way of ways(start)) {
      if (walked.has(start * 8 + way)) continue
      const path = walk(start, way)
      const points = path.map(place)
      pieces.push({ points, length: lengthOf(points), ends: [a, index.get(path[path.length - 1]) ?? a] })
    }
  }
  for (const start of samples) {
    if (seen[start] || index.has(start)) continue
    loops.push(walk(start, ways(start)[0]).slice(0, -1).map(place))
  }
  return { junctions, pieces, loops }
}

/** Every piece end at each junction. A piece that returns to its junction is there twice. */
function endsAt(pieces: Piece[]): Map<number, { piece: Piece; end: 0 | 1 }[]> {
  const at = new Map<number, { piece: Piece; end: 0 | 1 }[]>()
  for (const piece of pieces) {
    for (const end of [0, 1] as const) {
      const list = at.get(piece.ends[end])
      if (list) list.push({ piece, end })
      else at.set(piece.ends[end], [{ piece, end }])
    }
  }
  return at
}

/** Drops the stubs a skeleton grows towards corners and bumps in the stroke's edge. */
function dropStubs({ junctions, pieces }: Skeleton): Piece[] {
  const meeting = endsAt(pieces)
  const isStub = ({ piece, end }: { piece: Piece; end: 0 | 1 }): boolean => (
    meeting.get(piece.ends[1 - end])?.length === 1 && piece.length <= junctions[piece.ends[end]].half * 1.5 + 1
  )
  const dropped = new Set<Piece>()
  for (const list of meeting.values()) {
    if (list.length < 3) continue
    const stubs = list.filter(isStub).sort((a, b) => a.piece.length - b.piece.length)
    // A blob is nothing but stubs: its two longest are the best line there is.
    const spare = stubs.length === list.length ? stubs.slice(0, -2) : stubs
    for (const { piece } of spare) dropped.add(piece)
  }
  return pieces.filter((piece) => !dropped.has(piece))
}

/**
 * Two forks as one crossing, or null when they are too far apart for that. In
 * dense shading every fork is close to the next, so all of them are measured,
 * or one after another the whole drawing would shrink to a single point.
 */
function mergeForks(a: Junction, b: Junction): Junction | null {
  const forks = [...a.forks, ...b.forks]
  const at = forks.reduce((sum, p) => ({ x: sum.x + p.x / forks.length, y: sum.y + p.y / forks.length }), { x: 0, y: 0 })
  const half = Math.max(a.half, b.half)
  return forks.every((p) => between(p, at) <= half + 1) ? { at, half, forks } : null
}

/** Joins junctions closer than the stroke is wide: a crossing thins to two forks with a short bridge. */
function joinForks(junctions: Junction[], pieces: Piece[]): Piece[] {
  let left = pieces
  for (;;) {
    const meeting = endsAt(left)
    const forks = (junction: number): boolean => (meeting.get(junction)?.length ?? 0) >= 3
    const bridges = left
      .filter(({ ends: [a, b], length }) => a !== b && forks(a) && forks(b) && length <= junctions[a].half + junctions[b].half + 1)
      .sort((a, b) => a.length - b.length)
    if (bridges.length === 0) return left
    // Shortest first, and each junction once a round, since joining changes what it is next to.
    const moved = new Map<number, number>()
    const gone = new Set<Piece>()
    const busy = new Set<number>()
    for (const bridge of bridges) {
      const [a, b] = bridge.ends
      if (busy.has(a) || busy.has(b)) continue
      const merged = mergeForks(junctions[a], junctions[b])
      if (!merged) continue
      busy.add(a).add(b)
      moved.set(b, a)
      gone.add(bridge)
      junctions[a] = merged
    }
    if (gone.size === 0) return left
    left = left
      .filter((piece) => !gone.has(piece))
      .map((piece) => ({ ...piece, ends: [moved.get(piece.ends[0]) ?? piece.ends[0], moved.get(piece.ends[1]) ?? piece.ends[1]] }))
  }
}

/** Two pieces this far from a straight line are separate strokes, in radians. */
const STRAIGHT_ON = (50 * Math.PI) / 180
/** Samples over which a piece's direction at a junction is read. */
const DIRECTION_REACH = 8

interface Line {
  points: Point[]
  closed: boolean
  /** Whether the stroke simply stops at its start and at its end, rather than meeting another. */
  freeEnds: [boolean, boolean]
}

/** The pieces joined into strokes. */
function joinStrokes(junctions: Junction[], pieces: Piece[]): Line[] {
  type End = { piece: Piece; end: 0 | 1 }
  const index = new Map(pieces.map((piece, i) => [piece, i]))
  const key = ({ piece, end }: End): number => (index.get(piece) ?? 0) * 2 + end
  const meeting = endsAt(pieces)
  const points = new Map<Piece, Point[]>()
  for (const piece of pieces) {
    // Inside a junction the skeleton is pulled towards the other strokes, so those samples go.
    const clear = piece.points.filter((p) => piece.ends.every((end) => (
      (meeting.get(end)?.length ?? 0) < 3 || between(p, junctions[end].at) > junctions[end].half * 1.2 + 1
    )))
    points.set(piece, clear.length > 1 ? clear : [piece.points[piece.points.length >> 1]])
  }
  const from = ({ piece, end }: End): Point[] => {
    const own = points.get(piece) ?? []
    return end === 0 ? own : [...own].reverse()
  }

  const partner = new Map<number, End>()
  const attach = new Map<number, Point>()
  for (const [junction, list] of meeting) {
    if (list.length < 2) continue
    const directions = list.map((item) => {
      const own = from(item)
      const start = own.length > 1 ? own[0] : junctions[junction].at
      const far = own[Math.min(own.length - 1, DIRECTION_REACH)]
      return Math.atan2(far.y - start.y, far.x - start.x)
    })
    const pairs: { a: number; b: number; bend: number }[] = []
    for (let a = 0; a < list.length; a += 1) {
      for (let b = a + 1; b < list.length; b += 1) {
        const turn = Math.abs(directions[a] - directions[b])
        pairs.push({ a, b, bend: Math.abs(Math.PI - turn) })
      }
    }
    const taken = new Set<number>()
    let through: [Point, Point] | null = null
    for (const { a, b, bend } of pairs.sort((p, q) => p.bend - q.bend)) {
      if (taken.has(a) || taken.has(b) || (list.length > 2 && bend > STRAIGHT_ON)) continue
      taken.add(a).add(b)
      partner.set(key(list[a]), list[b])
      partner.set(key(list[b]), list[a])
      through ??= [from(list[a])[0], from(list[b])[0]]
    }
    list.forEach((item, i) => {
      if (taken.has(i)) return
      let target = junctions[junction].at
      if (through) {
        const [p, q] = through
        const [dx, dy] = [q.x - p.x, q.y - p.y]
        const t = Math.min(1, Math.max(0, ((target.x - p.x) * dx + (target.y - p.y) * dy) / (dx * dx + dy * dy || 1)))
        target = { x: p.x + dx * t, y: p.y + dy * t }
      }
      attach.set(key(item), target)
    })
  }

  const used = new Set<Piece>()
  const strokes: Line[] = []
  const follow = (start: End): void => {
    const line: Point[] = []
    const first = attach.get(key(start))
    if (first) line.push(first)
    let at = start
    for (;;) {
      used.add(at.piece)
      line.push(...from(at))
      const out: End = { piece: at.piece, end: at.end === 0 ? 1 : 0 }
      const next = partner.get(key(out))
      if (!next) {
        const last = attach.get(key(out))
        if (last) line.push(last)
        strokes.push({ points: line, closed: false, freeEnds: [!first, !last] })
        return
      }
      if (used.has(next.piece)) {
        strokes.push({ points: line, closed: true, freeEnds: [false, false] })
        return
      }
      at = next
    }
  }
  for (const piece of pieces) {
    for (const end of [0, 1] as const) if (!used.has(piece) && !partner.has(key({ piece, end }))) follow({ piece, end })
  }
  // What is left goes round without an end.
  for (const piece of pieces) if (!used.has(piece)) follow({ piece, end: 0 })
  return strokes
}

/** Points one sample apart, evened out over `sigma` samples; the ends of an open line stay put. */
function smooth(points: Point[], closed: boolean, sigma: number): Point[] {
  const even: Point[] = []
  const count = closed ? points.length : points.length - 1
  for (let i = 0; i < count; i += 1) {
    const [a, b] = [points[i], points[(i + 1) % points.length]]
    const steps = Math.max(1, Math.round(between(a, b)))
    for (let k = 0; k < steps; k += 1) even.push({ x: a.x + ((b.x - a.x) * k) / steps, y: a.y + ((b.y - a.y) * k) / steps })
  }
  if (!closed) even.push(points[points.length - 1])
  const n = even.length
  const at = (i: number): Point => {
    if (closed) return even[((i % n) + n) % n]
    // Mirrored through the end, which keeps both its place and its direction.
    if (i < 0) return { x: 2 * even[0].x - even[Math.min(n - 1, -i)].x, y: 2 * even[0].y - even[Math.min(n - 1, -i)].y }
    const last = even[n - 1]
    if (i >= n) return { x: 2 * last.x - even[Math.max(0, 2 * n - 2 - i)].x, y: 2 * last.y - even[Math.max(0, 2 * n - 2 - i)].y }
    return even[i]
  }
  const reach = Math.ceil(sigma * 2.5)
  return even.map((_, i) => {
    let [x, y, total] = [0, 0, 0]
    for (let k = -reach; k <= reach; k += 1) {
      const weight = Math.exp(-(k * k) / (2 * sigma * sigma))
      const p = at(i + k)
      x += p.x * weight
      y += p.y * weight
      total += weight
    }
    return { x: x / total, y: y / total }
  })
}

/** The drawn picture under the skeleton: how marked every sample is, and how deep inside the mark it lies. */
interface Drawn {
  levels: Float32Array
  depth: Float32Array
  cols: number
  rows: number
  threshold: number
}

/**
 * Moves a line's points to the middle of the stroke, measured across it. The
 * skeleton itself is up to a few samples off, most of all in its last stretch,
 * which is redrawn straight on instead.
 */
function centre(points: Point[], closed: boolean, freeEnds: [boolean, boolean], drawn: Drawn): Point[] {
  const { levels, depth, cols, rows, threshold } = drawn
  const n = points.length
  const inside = ({ x, y }: Point): boolean => {
    const [u, v] = [x + 0.5, y + 0.5]
    const [u0, v0] = [Math.floor(u), Math.floor(v)]
    if (u0 < 0 || v0 < 0 || u0 + 1 >= cols || v0 + 1 >= rows) return false
    const i = v0 * cols + u0
    const [s, t] = [u - u0, v - v0]
    return (levels[i] * (1 - s) + levels[i + 1] * s) * (1 - t) + (levels[i + cols] * (1 - s) + levels[i + cols + 1] * s) * t > threshold
  }
  const halfAt = ({ x, y }: Point): number => depth[Math.min(rows - 1, Math.max(0, Math.round(y + 0.5))) * cols + Math.min(cols - 1, Math.max(0, Math.round(x + 0.5)))]
  const centred = points.map((p, i) => {
    const before = points[closed ? (i - 3 + n) % n : Math.max(0, i - 3)]
    const after = points[closed ? (i + 3) % n : Math.min(n - 1, i + 3)]
    const length = between(before, after)
    if (length === 0) return p
    const across = { x: -(after.y - before.y) / length, y: (after.x - before.x) / length }
    const half = halfAt(p)
    const reach = half * 1.6 + 1
    const edge = (side: 1 | -1): number => {
      let distance = 0
      while (distance <= reach && inside({ x: p.x + across.x * side * distance, y: p.y + across.y * side * distance })) distance += 0.25
      return distance
    }
    const [left, right] = [edge(-1), edge(1)]
    // No edge close by on one side: another stroke joins here.
    if (left > reach || right > reach) return p
    return { x: p.x + (across.x * (right - left)) / 2, y: p.y + (across.y * (right - left)) / 2 }
  })
  if (closed) return centred
  const cut = freeEnds.map((free, end) => (free ? Math.ceil(halfAt(points[end === 0 ? 0 : n - 1]) + halfAt(points[end === 0 ? Math.min(n - 1, 6) : Math.max(0, n - 7)])) : 0))
  const middleRun = centred.slice(cut[0], n - cut[1])
  if (middleRun.length < DIRECTION_REACH) return centred
  const straightOn = (from: Point, inner: Point, end: Point): Point => {
    const length = between(inner, from) || 1
    const direction = { x: (from.x - inner.x) / length, y: (from.y - inner.y) / length }
    const distance = (end.x - from.x) * direction.x + (end.y - from.y) * direction.y
    return { x: from.x + direction.x * distance, y: from.y + direction.y * distance }
  }
  const look = Math.min(middleRun.length - 1, DIRECTION_REACH * 2)
  const last = middleRun.length - 1
  return [
    ...(cut[0] > 0 ? [straightOn(middleRun[0], middleRun[look], points[0])] : []),
    ...middleRun,
    ...(cut[1] > 0 ? [straightOn(middleRun[last], middleRun[last - look], points[n - 1])] : []),
  ]
}

/** Number of the separate mark each junction belongs to. */
function marksOf(junctions: Junction[], pieces: Piece[]): number[] {
  const mark = junctions.map((_, i) => i)
  const root = (i: number): number => {
    let at = i
    while (mark[at] !== at) at = mark[at] = mark[mark[at]]
    return at
  }
  for (const { ends: [a, b] } of pieces) mark[root(a)] = root(b)
  return mark.map((_, i) => root(i))
}

export function traceCenterlines(image: TraceImage, settings: CenterlineSettings): TraceResult {
  const { threshold, invert, width } = settings
  if (!hasUsableSize(settings) || !(threshold > 0 && threshold < 1)) return { ok: false, reason: 'invalid-size', count: 0 }
  const smoothing = clampSmoothing(settings.smoothing)
  const cols = image.cols + 2
  const marks = markLevels(image, invert)
  const levels = paddedLevels(settings.soft ? inkRidges(marks, image.cols, image.rows) : marks, image.cols, image.rows, 0.3 + smoothing * 0.25)
  const mask = settings.soft ? markStrokes(levels, cols, threshold, FADED_CREST, Infinity) : markStrokes(levels, cols, threshold)
  const depth = depths(mask, cols)
  thin(mask, cols)
  const skeleton = readSkeleton(mask, depth, cols)
  const scale = sampleSize(image, width)
  // A mark's size counts the stroke's own width; under three samples nothing was drawn.
  const smallest = Math.max(3, settings.smallest / Math.sqrt(scale.x * scale.y))

  const { junctions } = skeleton
  const mark = marksOf(junctions, skeleton.pieces)
  const size = new Map<number, number>()
  junctions.forEach(({ half }, i) => size.set(mark[i], Math.max(size.get(mark[i]) ?? 0, half * 2)))
  for (const { ends, length } of skeleton.pieces) size.set(mark[ends[0]], (size.get(mark[ends[0]]) ?? 0) + length)
  const kept = (junction: number): boolean => (size.get(mark[junction]) ?? 0) >= smallest

  const lines: Line[] = skeleton.loops
    .filter((points) => lengthOf(points) >= smallest)
    .map((points) => ({ points, closed: true, freeEnds: [false, false] }))
  const connected = new Set(skeleton.pieces.flatMap(({ ends }) => ends))
  // A dot has no direction: a short level line marks its place.
  const dot = ({ at, half }: Pick<Junction, 'at' | 'half'>): Line => (
    { points: [{ x: at.x - half / 2, y: at.y }, { x: at.x + half / 2, y: at.y }], closed: false, freeEnds: [false, false] }
  )
  junctions.forEach((junction, i) => {
    if (!connected.has(i) && kept(i)) lines.push(dot(junction))
  })
  const count = lines.length + skeleton.pieces.filter(({ ends }) => kept(ends[0])).length
  // Counted before the pieces are joined, because joining noise would take long for nothing.
  if (count > MAX_TRACED_SHAPES * 4) return { ok: false, reason: 'too-many', count }
  const pieces = joinForks(junctions, dropStubs({ ...skeleton, pieces: skeleton.pieces.filter(({ ends }) => kept(ends[0])) }))
  lines.push(...joinStrokes(junctions, pieces))
  if (lines.length === 0) return { ok: false, reason: 'empty', count: 0 }
  if (lines.length > MAX_TRACED_SHAPES) return { ok: false, reason: 'too-many', count: lines.length }

  // A line too short to have a direction, or a ring round a pinhole, is a dot as well.
  const drawable = lines.map((line): Line => {
    if (lengthOf(line.points) >= (line.closed ? 8 : 1)) return line
    const at = line.points.reduce((sum, p) => ({ x: sum.x + p.x / line.points.length, y: sum.y + p.y / line.points.length }), { x: 0, y: 0 })
    return dot({ at, half: 2 })
  })

  const drawn: Drawn = { levels, depth, cols, rows: image.rows + 2, threshold }
  const options = { ...fitOptions(smoothing, settings.corners), tolerance: 0.5 + smoothing * 0.12, cornerReach: 6 }
  const finish = ({ points, closed, freeEnds }: Line): SketchProfile => {
    const sigma = 1 + smoothing * 0.4
    const even = smooth(centre(smooth(points, closed, sigma), closed, freeEnds, drawn), closed, sigma)
    return transformProfile(closed ? fitClosedOutline(even, options) : fitOpenLine(even, options), { a: scale.x, b: 0, c: 0, d: scale.y, e: 0, f: 0 })
  }
  return { ok: true, outlines: drawable.map((line) => ({ profile: finish(line), hole: false, area: 0 })) }
}
