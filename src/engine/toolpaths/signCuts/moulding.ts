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
 * Moulding generator: an open cross-section swept along rails.
 *
 * Every pass runs at one distance from the rail and at one height. The height is
 * the lowest at which the cutter clears the cross-section on both sides, and a
 * point of the surface is never nearer to the rail than the cutter's reach
 * allows, so a pass cannot cut into its neighbours.
 */

import { findOperationTool } from '../../../toolPolicy'
import type { MouldingSettings, Operation, Point, Project, Tool } from '../../../types/project'
import { appendAll } from '../appendAll'
import { checkMaxCutDepthWarning, getOperationSafeZ, greedyNearestNeighbor, normalizeToolForProject } from '../geometry'
import { appendClampBlockedWarnings, clampKeepOutPaths, clampKeepOuts } from '../modelProtection'
import { guideFragmentsBlockedBy, splitGuideFragmentsOutside } from '../regionDomain'
import type { NormalizedTool, ToolpathPoint, ToolpathResult } from '../types'
import type { ToolpathWarning } from '../warningCodes'
import { cutterRise, flatRadius } from './cutterRise'
import { cleanRail, linesBeside, type Rail } from './railLines'
import { refusal, signCutResult, signShapes, SIZE_SLACK } from './signShapes'
import { CutterPath, distanceXY, mix } from './strokes'

/** Points along the cross-section that heights are worked out at. */
const PROFILE_SAMPLES = 2000
const MAX_SAMPLES = 20_000
const MAX_PASSES = 20_000
/** How far past the edge a cutter has to go to finish it, in radii. Aspire goes as far. */
const FULL_REACH = 1.01
/** Lines that lie side by side are joined when their ends are no further apart than this, in line spacings. */
const LINK_REACH = 1.05
const FLAT_SLACK = 1e-5

export function mouldingProfileId(operation: Operation): string | null {
  if (operation.target.source !== 'features') return null
  const { featureIds } = operation.target
  const chosen = operation.moulding?.profileId
  return chosen !== undefined && featureIds.includes(chosen) ? chosen : featureIds[featureIds.length - 1] ?? null
}

/** Cutters of the moulding's enabled clearing cuts, when the finish leaves out the flat areas they finished. */
function flatClearingTools(project: Project, operation: Operation): Tool[] {
  const { moulding, pass } = operation
  if (pass !== 'finish' || !moulding?.skipFlatRegions || !moulding.cutFlatRegions) return []
  return project.operations.filter((other) => other.kind === 'moulding' && other.pass === 'rough' && other.enabled
    && other.moulding?.groupId === moulding.groupId).flatMap((other) => findOperationTool(project, other) ?? [])
}

/** Everything a finish reads from its clearing cuts, for the toolpath cache. */
export function mouldingSiblingInputs(project: Project, operation: Operation): unknown {
  return flatClearingTools(project, operation)
}

interface Sample { offset: number; height: number }

/** The cross-section as heights at growing distances from the rail; its highest point is 0. */
interface Section {
  samples: Sample[]
  /** Where passes start and stop: the edges of the cross-section, moved out by the boundary offset. */
  from: number
  to: number
  lowest: number
  corners: number[]
  flats: Array<{ from: number; to: number; height: number }>
}

function section(points: readonly Point[], reversed: boolean, beyond: number, cutterRadius: number): Section | null {
  const ordered = reversed ? [...points].reverse() : points
  const top = Math.min(...ordered.map(({ y }) => y))
  const corners = ordered.map(({ x, y }): Sample => ({ offset: Math.abs(x - ordered[0].x), height: top - y }))
  const width = Math.max(...corners.map(({ offset }) => offset))
  if (!(width > SIZE_SLACK)) return null
  if (beyond > 0) {
    // Past both edges the surface goes on level.
    const { height: end } = corners.reduce((best, corner) => (corner.offset >= best.offset - SIZE_SLACK ? corner : best))
    corners.unshift({ offset: -beyond, height: corners[0].height })
    corners.push({ offset: width, height: end }, { offset: width + beyond, height: end })
  }
  // Fine enough for a round cutter to find a flat's height between two samples.
  const step = Math.max(width / MAX_SAMPLES, Math.min(width / PROFILE_SAMPLES, Math.sqrt(8 * cutterRadius * FLAT_SLACK)))
  const samples = [...corners]
  const flats: Section['flats'] = []
  for (let i = 1; i < corners.length; i += 1) {
    const [a, b] = [corners[i - 1], corners[i]]
    const [low, high] = a.offset <= b.offset ? [a, b] : [b, a]
    const span = high.offset - low.offset
    for (let index = Math.ceil(low.offset / step); index * step < high.offset; index += 1) {
      const offset = index * step
      samples.push({ offset, height: low.height + ((high.height - low.height) * (offset - low.offset)) / span })
    }
    if (span > SIZE_SLACK && Math.abs(a.height - b.height) < FLAT_SLACK) {
      const last = flats[flats.length - 1]
      if (last && Math.abs(last.height - a.height) < FLAT_SLACK && low.offset <= last.to + SIZE_SLACK) last.to = Math.max(last.to, high.offset)
      else flats.push({ from: low.offset, to: high.offset, height: a.height })
    }
  }
  samples.sort((a, b) => a.offset - b.offset)
  return { samples, from: -beyond, to: width + beyond, flats, lowest: Math.min(...corners.map(({ height }) => height)), corners: corners.map(({ offset }) => offset) }
}

/** Lowest height of the cutter's tip over a place, keeping `gap` away from the surface sideways. */
function tipHeight({ samples }: Section, tool: NormalizedTool, at: number, gap = 0): number {
  const reach = tool.radius + gap
  let low = 0
  let high = samples.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (samples[middle].offset < at - reach + SIZE_SLACK) low = middle + 1
    else high = middle
  }
  let tip = -Infinity
  for (let i = low; i < samples.length && samples[i].offset <= at + reach - SIZE_SLACK; i += 1) {
    const { offset, height } = samples[i]
    if (height > tip) tip = Math.max(tip, height - cutterRise(tool, Math.abs(offset - at) - gap))
  }
  return Number.isFinite(tip) ? tip : 0
}

/** Places worth looking at: evenly spaced ones, and where the cutter's side meets a corner. */
function places({ corners, from, to }: Section, tool: NormalizedTool, gap = 0): number[] {
  const side = tool.radius + gap
  const all = [from, to, ...corners.flatMap((corner) => [corner - side, corner, corner + side]),
    ...Array.from({ length: PROFILE_SAMPLES }, (_, i) => from + ((to - from) * i) / PROFILE_SAMPLES)]
  return all.filter((place) => place >= from && place <= to).sort((a, b) => a - b)
    .filter((place, index, sorted) => index === 0 || place - sorted[index - 1] > SIZE_SLACK / 10)
}

interface Pass { offset: number; height: number }

function finishPasses(shape: Section, tool: NormalizedTool, spacing: number, alongSurface: boolean): Pass[] | null {
  const { from, to } = shape
  if (!alongSurface) {
    const count = Math.max(1, Math.ceil((to - from) / spacing - SIZE_SLACK))
    if (count > MAX_PASSES) return null
    return Array.from({ length: count + 1 }, (_, i) => {
      const offset = from + ((to - from) * i) / count
      return { offset, height: tipHeight(shape, tool, offset) }
    })
  }
  const route = places(shape, tool).map((offset): Pass => ({ offset, height: tipHeight(shape, tool, offset) }))
  const lengths = [0]
  for (let i = 1; i < route.length; i += 1) {
    lengths.push(lengths[i - 1] + Math.hypot(route[i].offset - route[i - 1].offset, route[i].height - route[i - 1].height))
  }
  const total = lengths[lengths.length - 1]
  const count = Math.max(1, Math.ceil(total / spacing - SIZE_SLACK))
  if (count > MAX_PASSES) return null
  let index = 1
  return Array.from({ length: count + 1 }, (_, i) => {
    const along = (total * i) / count
    while (index < route.length - 1 && lengths[index] < along) index += 1
    const [a, b] = [route[index - 1], route[index]]
    const span = lengths[index] - lengths[index - 1]
    const t = span > 0 ? Math.min(1, (along - lengths[index - 1]) / span) : 0
    const offset = a.offset + (b.offset - a.offset) * t
    return { offset, height: Math.max(a.height + (b.height - a.height) * t, tipHeight(shape, tool, offset)) }
  })
}

interface Layer {
  height: number
  /** Height the layer above left. */
  above: number
  bands: Array<{ from: number; to: number }>
}

function bandsWhere(all: readonly number[], fits: (place: number) => boolean): Layer['bands'] {
  const bands: Layer['bands'] = []
  let open = false
  for (const place of all) {
    if (!fits(place)) open = false
    else if (open) bands[bands.length - 1].to = place
    else {
      bands.push({ from: place, to: place })
      open = true
    }
  }
  return bands
}

/** Where the clearing cutter's axis can go while it stands on each flat part, which is cut without an allowance. */
function flatLayers(shape: Section, tool: NormalizedTool): Array<Omit<Layer, 'above'>> {
  const all = places(shape, tool)
  return shape.flats.flatMap(({ from, to, height }) => {
    const bands = bandsWhere(all.filter((place) => place >= from - SIZE_SLACK && place <= to + SIZE_SLACK),
      (place) => tipHeight(shape, tool, place) <= height + FLAT_SLACK)
    return bands.length > 0 && height < -SIZE_SLACK ? [{ height, bands }] : []
  })
}

function clearingLayers(shape: Section, tool: NormalizedTool, operation: Operation, settings: MouldingSettings): Layer[] {
  const allowance = Math.max(0, settings.allowance)
  const all = places(shape, tool, allowance)
  const heights = new Map(all.map((place) => [place, tipHeight(shape, tool, place, allowance) + allowance]))
  const lowest = Math.min(0, ...heights.values())
  const levels: number[] = []
  const stepdown = operation.stepdown > 0 ? operation.stepdown : -lowest
  for (let level = stepdown; level < -lowest - SIZE_SLACK; level += stepdown) levels.push(-level)
  if (lowest < -SIZE_SLACK) levels.push(lowest)
  const layers = levels.map((height) => ({
    height, bands: bandsWhere(all, (place) => heights.get(place)! <= height + SIZE_SLACK),
  }))
  if (settings.cutFlatRegions) appendAll(layers, flatLayers(shape, tool))
  const above = (height: number) => Math.min(0, ...levels.filter((level) => level > height + SIZE_SLACK))
  return layers.sort((a, b) => b.height - a.height).map((layer) => ({ ...layer, above: above(layer.height) }))
}

/** A closed line that starts at its nearest place to the cutter, which need not be a corner. */
function startNearest(loop: readonly Point[], near: Point | null): Point[] {
  if (!near) return [...loop, loop[0]]
  let best = { distance: Infinity, index: 0, point: loop[0] }
  for (const [index, a] of loop.entries()) {
    const b = loop[(index + 1) % loop.length]
    const [dx, dy] = [b.x - a.x, b.y - a.y]
    const t = Math.min(1, Math.max(0, ((near.x - a.x) * dx + (near.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
    const point = { x: a.x + dx * t, y: a.y + dy * t }
    const distance = distanceXY(near, point)
    if (distance < best.distance) best = { distance, index, point }
  }
  const rest = [...loop.slice(best.index + 1), ...loop.slice(0, best.index + 1)]
  return [best.point, ...rest, best.point].filter((point, index, all) => index === 0 || distanceXY(point, all[index - 1]) > SIZE_SLACK)
}

/** Goes `distance` along the line at half the depth and comes back at full depth. */
function rampIn(path: CutterPath, line: readonly ToolpathPoint[], above: number, distance: number): void {
  const half = (above + line[0].z) / 2
  const out: ToolpathPoint[] = [line[0]]
  let left = distance
  for (let i = 1; i < line.length && left > SIZE_SLACK; i += 1) {
    const length = distanceXY(line[i - 1], line[i])
    out.push(length > left ? mix(line[i - 1], line[i], left / length) : line[i])
    left -= Math.min(length, left)
  }
  const gone = distance - Math.max(0, left)
  const lowered = (from: number, to: number, points: readonly ToolpathPoint[]) => {
    let along = 0
    return points.map((point, index) => {
      if (index > 0) along += distanceXY(points[index - 1], point)
      return { ...point, z: from + ((to - from) * along) / gone }
    })
  }
  path.route(lowered(above, half, out))
  lowered(half, line[0].z, [...out].reverse()).slice(1).forEach((point) => path.cutTo(point))
}

export function generateMouldingToolpath(project: Project, operation: Operation): ToolpathResult {
  const toolRecord = findOperationTool(project, operation)
  if (!toolRecord) return refusal(operation, { code: 'noToolAssigned' })
  const tool = normalizeToolForProject(toolRecord, project)
  if (!(tool.diameter > 0)) return refusal(operation, { code: 'toolDiameterPositive' })
  if (tool.type === 'v_bit' && !(tool.vBitAngle && tool.vBitAngle > 0 && tool.vBitAngle < 180)) return refusal(operation, { code: 'vBitAngleRange' })
  const { moulding: settings } = operation
  const spacing = operation.stepover * tool.diameter
  if (!settings || !(spacing > 0)) return refusal(operation, { code: 'contourSpacingPositive' })

  const profileId = mouldingProfileId(operation)
  const featureIds = operation.target.source === 'features' ? operation.target.featureIds : []
  const only = (ids: string[]) => signShapes(project, { ...operation, target: { source: 'features', featureIds: ids } })
  const profile = profileId === null ? [] : only([profileId])
  const rails = only(featureIds.filter((id) => id !== profileId))
  if (profile.length !== 1 || profile[0].closed || rails.length === 0) return refusal(operation, { code: 'mouldingNeedsRail' })

  const reachOf = (cutter: NormalizedTool) => (settings.autoBoundaryOffset
    ? cutter.radius * FULL_REACH : Math.max(0, settings.boundaryOffset))
  const beyond = reachOf(tool)
  const shape = section(profile[0].points, settings.reverseProfile, beyond, tool.radius)
  if (!shape) return refusal(operation, { code: 'mouldingNeedsRail' })
  const depth = -shape.lowest
  if (rails.some(({ topZ }) => topZ - depth < -SIZE_SLACK)) {
    return refusal(operation, { code: 'signCutTooDeep', params: { depth: depth.toFixed(2) } })
  }
  const warnings: ToolpathWarning[] = []
  const depthWarning = checkMaxCutDepthWarning(tool, depth)
  if (depthWarning) warnings.push(depthWarning)

  const path = new CutterPath(getOperationSafeZ(project))
  /** The lines of one pass, clear of clamps and in the direction of travel. */
  const linesAt = (rail: Rail, topZ: number, { offset, height }: Pass, backwards: boolean): Rail[] => {
    const lines = linesBeside(rail, offset, settings.sharpCorners, project)
    const options = { z: topZ + height, expansion: tool.radius }
    appendClampBlockedWarnings(warnings, clampKeepOuts(project, options).filter((keepOut) => guideFragmentsBlockedBy(lines, keepOut.paths)))
    const clear = splitGuideFragmentsOutside(lines, clampKeepOutPaths(project, options)).filter(({ points }) => points.length > 1)
    return backwards && !rail.closed ? clear.map(({ points, closed }) => ({ points: [...points].reverse(), closed })).reverse() : clear
  }
  const placed = ({ points, closed }: Rail, z: number): ToolpathPoint[] => (
    (closed ? startNearest(points, path.position) : points).map(({ x, y }) => ({ x, y, z }))
  )

  const ordered = operation.useSelectionOrder ? rails : greedyNearestNeighbor(rails, { positionOf: ({ points }) => points[0], start: { x: 0, y: 0 } })
  if (operation.pass === 'finish') {
    let passes = finishPasses(shape, tool, spacing, settings.varyStepover)
    if (!passes) return refusal(operation, { code: 'signCutTooFine' })
    for (const clearingTool of flatClearingTools(project, operation)) {
      const cutter = normalizeToolForProject(clearingTool, project)
      const cleared = section(profile[0].points, settings.reverseProfile, reachOf(cutter), cutter.radius)!
      const flats = flatLayers(cleared, cutter)
      const contact = flatRadius(tool) + spacing
      passes = passes.filter(({ offset, height }) => !flats.some((flat) => Math.abs(flat.height - height) < 2 * FLAT_SLACK
        && flat.bands.some(({ from, to }) => offset - contact >= from - flatRadius(cutter) && offset + contact <= to + flatRadius(cutter))))
    }
    for (const { points, closed, topZ } of ordered) {
      const drawn = cleanRail({ points, closed })
      const rail = settings.flipRail ? { points: [...drawn.points].reverse(), closed } : drawn
      let last: Pass | null = null
      for (const [index, pass] of passes.entries()) {
        const z = topZ + pass.height
        for (const [part, line] of linesAt(rail, topZ, pass, index % 2 === 1).entries()) {
          const route = placed(line, z)
          const at = path.position
          const sideways = last ? Math.abs(pass.offset - last.offset) : 0
          if (!at || !last || part > 0 || distanceXY(at, route[0]) > LINK_REACH * sideways + SIZE_SLACK * 100) {
            path.route(route)
            continue
          }
          if (sideways > SIZE_SLACK) {
            // Hop over whatever stands between the two passes.
            const between = Array.from({ length: 9 }, (_, i) => tipHeight(shape, tool, last!.offset + ((pass.offset - last!.offset) * i) / 8))
            const over = topZ + Math.max(last.height, pass.height, ...between) + spacing
            path.cutTo({ ...at, z: over })
            path.cutTo({ ...route[0], z: over })
          }
          route.forEach((point) => path.cutTo(point))
        }
        last = pass
      }
    }
    return signCutResult(operation, path.finish(), warnings)
  }

  const layers = clearingLayers(shape, tool, operation, settings)
  if (layers.reduce((sum, { bands }) => sum + bands.reduce((count, { from, to }) => count + (to - from) / spacing + 1, 0), 0) > MAX_PASSES) {
    return refusal(operation, { code: 'signCutTooFine' })
  }
  for (const { points, closed, topZ } of ordered) {
    const drawn = cleanRail({ points, closed })
    const rail = settings.flipRail ? { points: [...drawn.points].reverse(), closed } : drawn
    for (const { height, above, bands } of layers) {
      for (const { from, to } of bands) {
        const count = Math.ceil((to - from) / spacing - SIZE_SLACK)
        for (let index = 0; index <= count; index += 1) {
          const offset = count > 0 ? from + ((to - from) * index) / count : from
          for (const [part, line] of linesAt(rail, topZ, { offset, height }, index % 2 === 1).entries()) {
            const route = placed(line, topZ + height)
            const at = path.position
            const joined = at && index > 0 && part === 0 && distanceXY(at, route[0]) <= (LINK_REACH * (to - from)) / count + SIZE_SLACK * 100
            if (joined) route.forEach((point) => path.cutTo(point))
            else if (settings.rampDistance > SIZE_SLACK) {
              rampIn(path, route, topZ + above, settings.rampDistance)
              route.slice(1).forEach((point) => path.cutTo(point))
            } else path.route(route)
          }
        }
      }
    }
  }
  return signCutResult(operation, path.finish(), warnings)
}
