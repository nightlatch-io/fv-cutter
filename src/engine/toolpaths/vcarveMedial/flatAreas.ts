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
 * Flat-area clearing for the medial V-carve (`operation.clearFlatAreas`).
 *
 * Where a shape is wider than the V-bit can carve at the maximum depth, the
 * medial axis alone leaves the floor standing and the walls uncut. This adds
 * offset rings over that floor, starting at the ring that forms the wall bevel,
 * and splits the whole carve into stepdown passes.
 */

import type { CutDirection, Point } from '../../../types/project'
import { convertLength, type Units } from '../../../utils/units'
import { applyContourDirection, DEFAULT_CLIPPER_SCALE, fromClipperPath, toClipperPath } from '../geometry'
import { buildInsetRegions, pushRapidAndPlunge, retractToSafe, toClosedCutMoves } from '../pocket'
import type { ResolvedPocketRegion, ToolpathMove, ToolpathPoint } from '../types'
import ClipperLib from 'clipper-lib'
import type { MedialGraph } from './medialAxis'

/** Rings inside the wall ring are simplified by this much, since each offset adds arc points. */
const RING_TOLERANCE_MM = 0.005

/** Clipper rounding slack on the one-ring link distance. */
const LINK_SLACK = 1.01

/** Evenly spaced pass depths, none deeper than `stepdown` below the last. */
export function vcarvePassDepths(maxDepth: number, stepdown: number): number[] {
  const count = stepdown > 0 ? Math.max(1, Math.ceil(maxDepth / stepdown - 1e-6)) : 1
  return Array.from({ length: count }, (_, index) => (index === count - 1 ? maxDepth : (maxDepth * (index + 1)) / count))
}

function keepNodes(graph: MedialGraph, wanted: (clearance: number) => boolean): MedialGraph {
  const chosen = graph.nodes.map(({ clearance }) => wanted(clearance))
  const linked = graph.adjacency.map((neighbors, node) => neighbors.filter((other) => chosen[node] || chosen[other]))
  const kept = graph.nodes.map((_, node) => chosen[node] || linked[node].length > 0)
  const nextIndex: number[] = []
  let count = 0
  for (const keep of kept) nextIndex.push(keep ? count++ : -1)
  return {
    nodes: graph.nodes.filter((_, node) => kept[node]),
    adjacency: linked.filter((_, node) => kept[node]).map((neighbors) => neighbors.map((other) => nextIndex[other])),
  }
}

/** The part of the skeleton that still cuts below `minClearance`; earlier passes finished the rest. */
export function skeletonDeeperThan(graph: MedialGraph, minClearance: number): MedialGraph {
  return minClearance > 0 ? keepNodes(graph, (clearance) => clearance > minClearance) : graph
}

/** The part of the skeleton too narrow for a flat floor `maxClearance` wide on each side. */
export function skeletonShallowerThan(graph: MedialGraph, maxClearance: number): MedialGraph {
  return keepNodes(graph, (clearance) => clearance < maxClearance)
}

function cleanLoop(loop: Point[], tolerance: number): Point[] {
  return fromClipperPath(ClipperLib.Clipper.CleanPolygon(toClipperPath(loop), tolerance * DEFAULT_CLIPPER_SCALE))
}

/** Reopens a closed loop at the point on it nearest to `from`. */
function startNearest(loop: Point[], from: ToolpathPoint | null): { loop: Point[]; distance: number } {
  if (!from) return { loop, distance: Infinity }
  let distance = Infinity
  let index = 0
  let start = loop[0]
  for (let i = 0; i < loop.length; i += 1) {
    const a = loop[i]
    const b = loop[(i + 1) % loop.length]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const lengthSq = dx * dx + dy * dy
    const t = lengthSq > 0 ? Math.max(0, Math.min(1, ((from.x - a.x) * dx + (from.y - a.y) * dy) / lengthSq)) : 0
    const point = { x: a.x + dx * t, y: a.y + dy * t }
    const d = Math.hypot(point.x - from.x, point.y - from.y)
    if (d < distance) {
      distance = d
      index = i
      start = point
    }
  }
  return { loop: [start, ...loop.slice(index + 1), ...loop.slice(0, index + 1)], distance }
}

/**
 * Clears the floor of one region at one depth and returns the retracted tool
 * position. `wallInset` is the V-bit's half-width at that depth, so the first
 * ring cuts the bevel exactly to the shape's edge.
 */
export function clearFlatArea(params: {
  region: ResolvedPocketRegion
  wallInset: number
  stepover: number
  z: number
  safeZ: number
  units: Units
  direction: CutDirection
  moves: ToolpathMove[]
  position: ToolpathPoint | null
}): ToolpathPoint | null {
  const { wallInset, stepover, z, safeZ, units, moves } = params
  const inset = (region: ResolvedPocketRegion, delta: number) => buildInsetRegions(region, delta, units, ClipperLib.JoinType.jtRound)
  const tolerance = convertLength(RING_TOLERANCE_MM, 'mm', units)
  let position = params.position

  // Depth first, so the rings of one area are finished before the next begins.
  const stack = inset(params.region, wallInset).reverse().map((region) => ({ region, atWall: true }))
  let leavingWall = true
  while (stack.length > 0) {
    const { region, atWall } = stack.pop()!
    // The outer ring goes last: the next ring inwards starts beside it.
    const loops = applyContourDirection([...region.islands, region.outer].filter((loop) => loop.length >= 3), params.direction)
    for (const source of loops) {
      const { loop, distance } = startNearest(source, position)
      const entry = { ...loop[0], z }
      // With one end a stepover or more inside the wall ring, no point of a link this
      // short is nearer to a wall than that ring. Between two wall rings it could be.
      if (position && position.z === z && !(atWall && leavingWall) && distance <= stepover * LINK_SLACK) {
        if (distance > 0) moves.push({ kind: 'cut', from: position, to: entry })
        position = entry
      } else {
        position = pushRapidAndPlunge(moves, retractToSafe(moves, position, safeZ), entry, safeZ)
      }
      const cuts = toClosedCutMoves([...loop, loop[0]], z)
      for (const cut of cuts) moves.push(cut)
      position = cuts.at(-1)?.to ?? position
      leavingWall = atWall
    }
    const inner = inset(region, stepover).map((ring) => ({
      ...ring,
      outer: cleanLoop(ring.outer, tolerance),
      islands: ring.islands.map((island) => cleanLoop(island, tolerance)).filter((island) => island.length >= 3),
    })).filter((ring) => ring.outer.length >= 3)
    for (let i = inner.length - 1; i >= 0; i -= 1) stack.push({ region: inner[i], atWall: false })
  }
  return retractToSafe(moves, position, safeZ)
}
