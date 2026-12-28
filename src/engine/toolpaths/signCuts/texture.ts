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
 * Texture generator: rows of short grooves with random length, depth and
 * overlap, or the selected shapes each cut at a random depth.
 */

import { findOperationTool } from '../../../toolPolicy'
import type { Operation, Point, Project, TextureSettings } from '../../../types/project'
import { appendAll } from '../appendAll'
import { checkMaxCutDepthWarning, DEFAULT_CLIPPER_SCALE, flattenProfile, fromClipperPath, getOperationSafeZ, greedyNearestNeighbor, normalizeToolForProject, normalizeWinding, toClipperPath } from '../geometry'
import { appendClampBlockedWarnings, clampKeepOuts } from '../modelProtection'
import { offsetPaths } from '../pocket'
import type { ToolpathPoint, ToolpathResult } from '../types'
import type { ToolpathWarning } from '../warningCodes'
import { coveredArea, refusal, signCutResult, signShapes, SIZE_SLACK } from './signShapes'
import { clampsInTheWay, CutterPath, lengthsAlong, MAX_DECORATIVE_LINES, rotated, routeLayers, sharesInside } from './strokes'

/** Steps along each half of a groove. */
const HALF_GROOVE_STEPS = 8

/** Half of a groove from its end to its middle, as shares of the half length and the depth. Aspire cuts the same curve. */
const HALF_GROOVE = Array.from({ length: HALF_GROOVE_STEPS + 1 }, (_, step) => {
  const t = step / HALF_GROOVE_STEPS
  const [early, late, end] = [3 * (1 - t) ** 2 * t, 3 * (1 - t) * t ** 2, t ** 3]
  return { along: 0.25 * early + 0.5 * late + end, depth: 0.125 * early + late + end }
})
/** A whole groove, as shares of its length and depth. */
const GROOVE = [
  ...HALF_GROOVE.map(({ along, depth }) => ({ along: along / 2, depth })),
  ...HALF_GROOVE.slice(0, -1).reverse().map(({ along, depth }) => ({ along: 1 - along / 2, depth })),
]

function grooveDepth(along: number): number {
  const next = Math.max(1, GROOVE.findIndex((stop) => stop.along >= along))
  const [a, b] = [GROOVE[next - 1], GROOVE[next]]
  return a.depth + ((b.depth - a.depth) * (along - a.along)) / (b.along - a.along)
}

/** Numbers from 0 to 1 that repeat for the same seed (mulberry32). */
function randomNumbers(seed: number): () => number {
  let state = Math.trunc(seed) | 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

interface Groove { from: Point; to: Point; depth: number }

function grooves(area: Point[][], settings: TextureSettings, maxDepth: number, random: () => number): Groove[] | null {
  const { length, rowSpacing, angle } = settings
  const between = (low: number, high: number) => low + (high - low) * random()
  const level = area.map((loop) => loop.map((point) => rotated(point, -angle)))
  const points = level.flat()
  if (points.length === 0) return []
  const box = points.reduce(({ minX, maxX, minY, maxY }, { x, y }) => ({
    minX: Math.min(minX, x), maxX: Math.max(maxX, x), minY: Math.min(minY, y), maxY: Math.max(maxY, y),
  }), { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity })
  const rows = Math.floor((box.maxY - box.minY) / rowSpacing) + 1
  const shortest = length * settings.minLength * (1 - settings.overlap)
  if (rows * ((box.maxX - box.minX + length) / Math.max(shortest, length * 0.01)) > MAX_DECORATIVE_LINES) return null

  const drawn: Groove[] = []
  for (let row = 0; row < rows; row += 1) {
    const y = box.minY + (box.maxY - box.minY - (rows - 1) * rowSpacing) / 2 + row * rowSpacing
    const inRow: Groove[] = []
    let x = box.minX - random() * length
    while (x < box.maxX) {
      const long = between(settings.minLength, 1) * length
      const depth = between(settings.minDepth, 1) * maxDepth
      const stray = () => between(-1, 1) * settings.wander * rowSpacing
      const from = { x, y: y + stray() }
      const to = { x: x + long, y: y + stray() }
      const at = (t: number) => ({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t })
      for (const [start, end] of sharesInside(level, from, to)) {
        // A groove cut short by the edge is shallower too, so its slopes stay the same.
        if ((end - start) * long > SIZE_SLACK) inRow.push({ from: at(start), to: at(end), depth: depth * (end - start) })
      }
      x += long * Math.max(0.01, 1 - settings.overlap * between(1 - settings.overlapVariation, 1))
    }
    appendAll(drawn, row % 2 === 1 ? inRow.reverse().map(({ from, to, depth }) => ({ from: to, to: from, depth })) : inRow)
  }
  return drawn.map(({ from, to, depth }) => ({ from: rotated(from, angle), to: rotated(to, angle), depth }))
}

/** A shape cut at one depth, or rising out of the material at both ends. */
function patternRoute(points: readonly Point[], depth: number, rampEnds: boolean, topZ: number): ToolpathPoint[] {
  if (!rampEnds) return points.map(({ x, y }) => ({ x, y, z: topZ - depth }))
  const lengths = lengthsAlong(points)
  const total = lengths[lengths.length - 1]
  const stops = [...new Set([...GROOVE.map(({ along }) => along), ...lengths.map((length) => length / total)])].sort((a, b) => a - b)
  let segment = 1
  return stops.map((along) => {
    while (segment < points.length - 1 && lengths[segment] < along * total) segment += 1
    const [a, b] = [points[segment - 1], points[segment]]
    const span = lengths[segment] - lengths[segment - 1]
    const t = span > 0 ? (along * total - lengths[segment - 1]) / span : 0
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: topZ - depth * grooveDepth(along) }
  })
}

export function generateTextureToolpath(project: Project, operation: Operation): ToolpathResult {
  const toolRecord = findOperationTool(project, operation)
  if (!toolRecord) return refusal(operation, { code: 'noToolAssigned' })
  const tool = normalizeToolForProject(toolRecord, project)
  if (!(tool.diameter > 0)) return refusal(operation, { code: 'toolDiameterPositive' })
  const maxDepth = operation.carveDepth
  if (!(maxDepth > 0)) return refusal(operation, { code: 'carveDepthPositive' })
  const settings = operation.texture
  if (!settings || !(settings.pattern || (settings.length > 0 && settings.rowSpacing > 0))) {
    return refusal(operation, { code: 'textureSizeInvalid' })
  }

  const wholeBoard = operation.target.source === 'stock'
  const shapes = signShapes(project, operation).filter(({ closed }) => settings.pattern || closed)
  if (shapes.length === 0 && (settings.pattern || !wholeBoard)) return refusal(operation, { code: 'signCutNoShapes' })
  const topZ = wholeBoard ? project.stock.thickness : Math.max(...shapes.map((shape) => shape.topZ))
  const lowest = wholeBoard ? topZ : Math.min(...shapes.map((shape) => shape.topZ))
  if ((settings.pattern ? lowest : topZ) - maxDepth < -SIZE_SLACK) {
    return refusal(operation, { code: 'signCutTooDeep', params: { depth: maxDepth.toFixed(2) } })
  }

  const warnings: ToolpathWarning[] = []
  const depthWarning = checkMaxCutDepthWarning(tool, maxDepth)
  if (depthWarning) warnings.push(depthWarning)
  const random = randomNumbers(settings.seed)
  const routes: Array<{ points: ToolpathPoint[]; topZ: number }> = []
  if (settings.pattern) {
    for (const shape of shapes) {
      const points = shape.closed ? [...shape.points, shape.points[0]] : shape.points
      const depth = maxDepth * (settings.minDepth + (1 - settings.minDepth) * random())
      if (lengthsAlong(points)[points.length - 1] > SIZE_SLACK) {
        routes.push({ points: patternRoute(points, depth, settings.rampEnds, shape.topZ), topZ: shape.topZ })
      }
    }
  } else {
    let area = wholeBoard ? [toClipperPath(normalizeWinding(flattenProfile(project.stock.profile).points, false))] : coveredArea(shapes)
    if (Math.abs(settings.boundaryOffset) > SIZE_SLACK) {
      area = offsetPaths(area, settings.boundaryOffset * DEFAULT_CLIPPER_SCALE, project.meta.units)
    }
    const drawn = grooves(area.map((path) => fromClipperPath(path)), settings, maxDepth, random)
    if (!drawn) return refusal(operation, { code: 'signCutTooFine' })
    for (const { from, to, depth } of drawn) {
      routes.push({ points: patternRoute([from, to], depth, true, topZ), topZ })
    }
  }

  const path = new CutterPath(getOperationSafeZ(project))
  const ordered = !settings.pattern || operation.useSelectionOrder ? routes : greedyNearestNeighbor(routes, {
    positionOf: ({ points }) => points[0], exitOf: ({ points }) => points[points.length - 1], start: { x: 0, y: 0 },
  })
  const keepOuts = clampKeepOuts(project, { z: lowest - maxDepth, expansion: tool.radius })
  for (const { points, topZ: top } of ordered) {
    const blocking = keepOuts.length > 0 ? clampsInTheWay(keepOuts, points) : []
    if (blocking.length > 0) {
      appendClampBlockedWarnings(warnings, blocking)
      continue
    }
    for (const layer of routeLayers(points, top, operation.stepdown)) path.continueInto(layer)
  }
  return signCutResult(operation, path.finish(), warnings)
}
