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
 * Inlay generator: a pocket and a plug that fit each other.
 *
 * V-carve style. The pocket is a V-carve with a flat floor. The plug is cut
 * upside down from a mirrored copy: at `plugDepth` below its face the plug has
 * exactly the drawn outline, and the same V-bit gives it the slope of the
 * pocket wall. Turned over, that outline lands on the surface of the pocket
 * board, the plug reaches `plugDepth` into the pocket, and the boards stay
 * `surfaceGap` apart for the saw.
 *
 * Straight style. Both parts are cut with an end mill, whose radius rounds the
 * pocket's inside corners and the plug's. Both are cut from one outline with
 * all those corners already rounded, so they match. The pocket can be cut out as
 * a hole, and the plug can keep a shelf below its face that stops it from
 * passing through that hole. When two cuts of the pocket use different end
 * mills, the smallest makes the wall and only clears what the larger leaves.
 *
 * An end mill's work is an ordinary pocket or edge route on derived shapes
 * (`inlayCuts`); only the V-bit's walls are generated here.
 */

import ClipperLib from 'clipper-lib'
import { createDefinitionForFeatureWithId, createFeatureInstance } from '../../../store/helpers/featureDefinitions'
import { findOperationTool } from '../../../toolPolicy'
import { getStockBounds, polygonProfile, type InlaySettings, type Operation, type Point, type Project, type SketchFeature, type Tool } from '../../../types/project'
import { applyContourDirection, checkMaxCutDepthWarning, DEFAULT_CLIPPER_SCALE, fromClipperPath, getOperationClearance, getOperationSafeZ, modelClearanceTopZ, normalizeToolForProject, toClipperPath } from '../geometry'
import { appendClampBlockedWarnings, clampKeepOutPaths, clampsBlockingArea, differenceClipperPaths } from '../modelProtection'
import { offsetPaths, pushRapidAndPlunge, retractToSafe } from '../pocket'
import { splitGuideFragmentsOutside } from '../regionDomain'
import { pointsBounds } from '../tabs'
import { regionsForPaths } from '../flatBottomVCarveTarget'
import type { ClipperPath, NormalizedTool, ToolpathMove, ToolpathPoint, ToolpathResult } from '../types'
import { clearFlatArea, skeletonDeeperThan, skeletonShallowerThan, vcarvePassDepths } from '../vcarveMedial/flatAreas'
import { computeMedialAxis } from '../vcarveMedial/medialAxis'
import { resolveMedialResolution } from '../vcarveMedial/resolution'
import { emitMedialToolpath } from '../vcarveMedial/toolpath'
import { convertLength } from '../../../utils/units'
import type { ToolpathWarning } from '../warningCodes'
import { coveredArea, refusal, signCutResult, signShapes, SIZE_SLACK, type SignShape } from './signShapes'

/** Far below what a router can hold, but enough to keep the point count of offset outlines down. */
const OUTLINE_TOLERANCE_MM = 0.002

export function inlaySiblings(project: Project, operation: Operation): Operation[] {
  const groupId = operation.inlay?.groupId
  return project.operations.filter((other) => other.id !== operation.id && other.enabled
    && other.kind === 'inlay' && other.inlay?.groupId === groupId)
}

/** The end mills of one part of the inlay, smallest first. */
function partMills(project: Project, operation: Operation, part: InlaySettings['part']): NormalizedTool[] {
  return inlaySiblings(project, operation).flatMap((other) => {
    const tool = other.inlay?.part === part ? findOperationTool(project, other) : null
    return tool && isEndMill(tool) ? [normalizeToolForProject(tool, project)] : []
  }).sort((a, b) => a.radius - b.radius)
}

function siblingTool(project: Project, operation: Operation, fits: (other: Operation, tool: Tool) => boolean): NormalizedTool | null {
  for (const other of inlaySiblings(project, operation)) {
    const tool = findOperationTool(project, other)
    if (tool && fits(other, tool)) return normalizeToolForProject(tool, project)
  }
  return null
}

/** Everything read from the other operations of the inlay, for the toolpath cache. */
export function inlaySiblingInputs(project: Project, operation: Operation): unknown {
  return inlaySiblings(project, operation).map((other) => ({
    part: other.inlay?.part,
    tool: project.tools.find(({ id }) => id === other.toolRef) ?? null,
  }))
}

const isVBit = (tool: { type: string }): boolean => tool.type === 'v_bit'
const isEndMill = (tool: { type: string }): boolean => tool.type === 'flat_endmill'

interface VCarveInlay {
  /** The area the V-bit's walls enclose. */
  opening: ClipperPath[]
  topZ: number
  /** Depth of the plane where the cut has the drawn outline. */
  outlineDepth: number
  depth: number
  slope: number
}

interface Plan {
  settings: InlaySettings
  tool: NormalizedTool
  topZ: number
  area: ClipperPath[]
  /** What the cut reports whichever cutter makes it. */
  notices: ToolpathWarning[]
}

type Planned<T> = { value: T } | { warning: ToolpathWarning }

function offsetArea(project: Project, paths: ClipperPath[], distance: number): ClipperPath[] {
  if (paths.length === 0 || Math.abs(distance) * DEFAULT_CLIPPER_SCALE < 1) return paths
  return offsetPaths(paths, distance * DEFAULT_CLIPPER_SCALE, project.meta.units, ClipperLib.JoinType.jtRound)
}

/** The shapes that lie inside another one. */
function enclosedShapes(shapes: SignShape[]): SignShape[] {
  const outlines = shapes.map(({ points }) => pointsBounds(points))
  return shapes.filter((_, index) => outlines.some((outer, other) => {
    const inner = outlines[index]
    return other !== index && outer.minX < inner.minX && outer.maxX > inner.maxX && outer.minY < inner.minY && outer.maxY > inner.maxY
  }))
}

function planInlay(project: Project, operation: Operation): Planned<Plan> {
  const toolRecord = findOperationTool(project, operation)
  if (!toolRecord) return { warning: { code: 'noToolAssigned' } }
  const tool = normalizeToolForProject(toolRecord, project)
  const settings = operation.inlay
  if (!settings) return { warning: { code: 'inlayDepthInvalid' } }
  if (!isEndMill(tool) && !(isVBit(tool) && settings.style === 'v_carve')) return { warning: { code: 'inlayNeedsTool' } }
  if (!(tool.diameter > 0)) return { warning: { code: 'toolDiameterPositive' } }
  const { style, pocketDepth, plugDepth, surfaceGap, margin, fitGap } = settings
  const { stepDepth = 0, stepWidth = 0 } = settings
  const valid = pocketDepth > 0 && plugDepth > 0 && (style === 'straight'
    ? fitGap >= 0 && stepWidth >= 0 && stepDepth >= 0 && stepDepth < plugDepth
    : plugDepth <= pocketDepth + SIZE_SLACK && surfaceGap > 0 && (margin > 0 || settings.plugBorder === 'drawn'))
  if (!valid) return { warning: { code: 'inlayDepthInvalid' } }
  const shapes = signShapes(project, operation).filter(({ closed }) => closed)
  const area = coveredArea(shapes)
  if (area.length === 0) return { warning: { code: 'signCutNoShapes' } }
  const topZ = Math.max(...shapes.map((shape) => shape.topZ))
  const depth = settings.part === 'pocket' ? pocketDepth : style === 'straight' ? plugDepth : plugDepth + surfaceGap
  if (topZ - depth < -SIZE_SLACK) return { warning: { code: 'signCutTooDeep', params: { depth: depth.toFixed(2) } } }
  const drawnBorder = settings.part === 'plug' && style === 'v_carve' && settings.plugBorder === 'drawn'
  const parts = drawnBorder ? enclosedShapes(shapes) : shapes
  if (parts.length === 0) return { warning: { code: 'inlayNeedsBorder' } }
  const { minX, maxX, minY, maxY } = getStockBounds(project.stock)
  const offStock = parts.some(({ points }) => points.some(({ x, y }) => (
    x < minX - SIZE_SLACK || x > maxX + SIZE_SLACK || y < minY - SIZE_SLACK || y > maxY + SIZE_SLACK
  )))
  return { value: { settings, tool, topZ, area, notices: offStock ? [{ code: 'inlayOffStock' }] : [] } }
}

function planVCarve(project: Project, operation: Operation, { settings, tool, topZ, area }: Plan): Planned<VCarveInlay> {
  const bit = isVBit(tool) ? tool : siblingTool(project, operation, (_, candidate) => isVBit(candidate))
  if (!bit) return { warning: { code: 'inlayNeedsVBit' } }
  if (!(bit.vBitAngle && bit.vBitAngle > 0 && bit.vBitAngle < 180)) return { warning: { code: 'vBitAngleRange' } }
  const slope = Math.tan((bit.vBitAngle * Math.PI) / 360)
  const plug = settings.part === 'plug'
  const outlineDepth = plug ? settings.plugDepth : 0
  const depth = plug ? settings.plugDepth + settings.surfaceGap : settings.pocketDepth
  if (depth * slope > bit.radius + SIZE_SLACK) {
    return { warning: { code: 'signCutToolTooSmall', params: { diameter: (2 * depth * slope).toFixed(2) } } }
  }
  // With its border drawn, the plug's shapes are already the holes of the area to clear.
  if (!plug || settings.plugBorder === 'drawn') return { value: { opening: area, topZ, outlineDepth, depth, slope } }

  // Round corners at least as wide as the wall, so the V-bit has no corner of the border to carve.
  const border = Math.max(settings.margin, settings.surfaceGap * slope * 1.05)
  const xs = area.flatMap((path) => path.map(({ X }) => X / DEFAULT_CLIPPER_SCALE))
  const ys = area.flatMap((path) => path.map(({ Y }) => Y / DEFAULT_CLIPPER_SCALE))
  let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity]
  for (const x of xs) { minX = Math.min(minX, x); maxX = Math.max(maxX, x) }
  for (const y of ys) { minY = Math.min(minY, y); maxY = Math.max(maxY, y) }
  const box = toClipperPath([{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }])
  const opening = differenceClipperPaths(offsetArea(project, [box], border), area)
  return { value: { opening, topZ, outlineDepth, depth, slope } }
}

/** The flat floor at full depth, before an end mill's radius limits it. */
function flatFloor(project: Project, { opening, depth, outlineDepth, slope }: VCarveInlay): ClipperPath[] {
  return offsetArea(project, opening, -(depth - outlineDepth) * slope)
}

/**
 * Drops points closer together than `tolerance` and slivers thinner than it.
 * Offsetting back and forth leaves both. A sliver would count as an island,
 * and the end mill would keep a whole radius away from it.
 */
export function tidyArea(area: ClipperPath[], tolerance: number): ClipperPath[] {
  const distance = tolerance * DEFAULT_CLIPPER_SCALE
  return area.map((path) => ClipperLib.Clipper.CleanPolygon(path, distance) as ClipperPath).filter((path) => {
    if (path.length < 3) return false
    const length = path.reduce((sum, { X, Y }, index) => {
      const next = path[(index + 1) % path.length]
      return sum + Math.hypot(next.X - X, next.Y - Y)
    }, 0)
    return Math.abs(ClipperLib.Clipper.Area(path)) > (length / 2) * distance
  })
}

function outlineTolerance(project: Project): number {
  return convertLength(OUTLINE_TOLERANCE_MM, 'mm', project.meta.units)
}

/** The part of an area an end mill can cover. */
function millable(project: Project, area: ClipperPath[], radius: number): ClipperPath[] {
  return tidyArea(offsetArea(project, offsetArea(project, area, -radius), radius), outlineTolerance(project))
}

interface CutShape {
  operation: 'add' | 'subtract'
  points: Point[]
}

/**
 * The project reduced to the shapes of one derived cut. Models go too: an end
 * mill would refuse to cut into them, but an inlay is cut before the relief
 * around it, and the V-bit ignores them as well. Travel still clears them.
 */
function projectWithShapes(project: Project, shapes: CutShape[], topZ: number, bottomZ: number): Project {
  const featureDefinitions = { ...project.featureDefinitions }
  const features = shapes.map(({ operation, points }, index) => {
    const feature: SketchFeature = {
      id: `inlay-shape-${index}`,
      name: `Inlay ${index + 1}`,
      kind: 'polygon',
      folderId: null,
      sketch: { profile: polygonProfile(points), origin: { x: 0, y: 0 }, orientationAngle: 0, dimensions: [], constraints: [] },
      operation, z_top: topZ, z_bottom: bottomZ, visible: true, locked: false,
    }
    const { definitionId, definition } = createDefinitionForFeatureWithId(feature, feature.id)
    featureDefinitions[definitionId] = definition
    return createFeatureInstance(feature, definitionId)
  })
  const local = { ...project, featureDefinitions, features }
  const modelRise = modelClearanceTopZ(project) - modelClearanceTopZ(local)
  return { ...local, meta: { ...project.meta, operationClearanceZ: getOperationClearance(project) + modelRise } }
}

function derivedCut(
  project: Project, operation: Operation, kind: 'pocket' | 'edge_route_inside' | 'edge_route_outside',
  shapes: CutShape[], topZ: number, bottomZ: number,
): { project: Project; operation: Operation } {
  const role = kind === 'edge_route_outside' ? 'add' : 'subtract'
  const local = projectWithShapes(project, shapes, topZ, bottomZ)
  const featureIds = shapes.flatMap((shape, index) => (shape.operation === role ? [`inlay-shape-${index}`] : []))
  const { inlay: _inlay, ...rest } = operation
  return {
    project: local,
    operation: {
      ...rest, kind, pass: 'rough', target: { source: 'features', featureIds }, machiningOrder: 'level_first',
      stockToLeaveRadial: 0, stockToLeaveAxial: 0, cornerRelief: 'none',
      ...(kind === 'pocket' ? {} : { edgeStrategy: 'contour' as const }),
    },
  }
}

function pocketCut(project: Project, operation: Operation, area: ClipperPath[], topZ: number, bottomZ: number) {
  const shapes = regionsForPaths(area).flatMap(({ outer, islands }): CutShape[] => [
    { operation: 'subtract', points: outer },
    ...islands.map((points) => ({ operation: 'add' as const, points })),
  ])
  return derivedCut(project, operation, 'pocket', shapes, topZ, bottomZ)
}

/** One outline that both cutters can follow into every corner. */
function matchedOutline(project: Project, area: ClipperPath[], pocketRadius: number, plugRadius: number): ClipperPath[] {
  let outline = area
  for (let pass = 0; pass < 2; pass += 1) {
    outline = offsetArea(project, millable(project, outline, pocketRadius), plugRadius)
    outline = offsetArea(project, outline, -plugRadius)
  }
  return outline
}

/** What one of a straight pocket's end mills has to clear, given the others: nothing, or one area. */
function pocketShare(project: Project, operation: Operation, cavity: ClipperPath[], radius: number): ClipperPath[][] {
  const others = partMills(project, operation, 'pocket').map((tool) => tool.radius)
  const smaller = others.some((other) => other < radius - SIZE_SLACK)
  const larger = others.filter((other) => other > radius + SIZE_SLACK)
  const own = smaller ? millable(project, cavity, radius) : cavity
  if (larger.length === 0 || own.length === 0) return own.length > 0 ? [own] : []
  const cleared = millable(project, cavity, Math.min(...larger))
  const left = tidyArea(differenceClipperPaths(own, cleared), outlineTolerance(project))
  if (left.length === 0) return []
  // Room for the cutter to work from the cleared side.
  const beyond = differenceClipperPaths(own, offsetArea(project, left, 2.1 * radius))
  const share = tidyArea(differenceClipperPaths(own, beyond), outlineTolerance(project))
  return share.length > 0 ? [share] : []
}

interface InlayCuts {
  cuts: { project: Project; operation: Operation }[]
  warnings: ToolpathWarning[]
}

/** The ordinary cuts an end mill makes for its part of the inlay; null when the V-bit generator has to answer. */
export function inlayCuts(project: Project, operation: Operation): InlayCuts | null {
  const planned = planInlay(project, operation)
  if ('warning' in planned || !isEndMill(planned.value.tool)) return null
  const { settings, tool, topZ, area, notices } = planned.value
  const nothing: InlayCuts = { cuts: [], warnings: [...notices, { code: 'inlayNothingToClear' }] }
  if (settings.style === 'v_carve') {
    const carve = planVCarve(project, operation, planned.value)
    if ('warning' in carve) return null
    const floor = millable(project, flatFloor(project, carve.value), tool.radius)
    if (floor.length === 0) return nothing
    return { cuts: [pocketCut(project, operation, floor, topZ, topZ - carve.value.depth)], warnings: notices }
  }

  const mate = settings.part === 'pocket' ? 'plug' : 'pocket'
  const own = Math.min(tool.radius, ...partMills(project, operation, settings.part).map(({ radius }) => radius))
  const other = partMills(project, operation, mate)[0]?.radius ?? own
  const outline = settings.part === 'pocket' ? matchedOutline(project, area, own, other) : matchedOutline(project, area, other, own)
  if (outline.length === 0) return nothing
  if (settings.part === 'pocket') {
    const cavity = offsetArea(project, outline, settings.gapOn === 'pocket' ? settings.fitGap : 0)
    const bottomZ = topZ - settings.pocketDepth
    const cuts = settings.hole
      ? outlineCuts(project, operation, cavity, 'hole', topZ, bottomZ)
      : pocketShare(project, operation, cavity, tool.radius).map((share) => pocketCut(project, operation, share, topZ, bottomZ))
    return cuts.length > 0 ? { cuts, warnings: notices } : nothing
  }
  const face = offsetArea(project, outline, settings.gapOn === 'pocket' ? 0 : -settings.fitGap)
  const { stepDepth = 0, stepWidth = 0 } = settings
  const bottomZ = Math.max(0, topZ - settings.plugDepth)
  if (!(stepDepth > 0 && stepWidth > 0)) {
    const cuts = outlineCuts(project, operation, face, 'part', topZ, bottomZ)
    return cuts.length > 0 ? { cuts, warnings: notices } : nothing
  }
  if (face.length === 0) return nothing
  // Clear the shelf and the path of the cut that follows it, then cut the plug out around the shelf.
  const shelf = offsetArea(project, face, stepWidth)
  const lowered = differenceClipperPaths(offsetArea(project, shelf, tool.diameter * 1.02), face)
  const shelfZ = topZ - stepDepth
  return {
    cuts: [pocketCut(project, operation, lowered, topZ, shelfZ), ...outlineCuts(project, operation, shelf, 'part', shelfZ, bottomZ)],
    warnings: notices,
  }
}

/** Cuts an area loose along its outlines, as a part to keep or as a hole. */
function outlineCuts(project: Project, operation: Operation, area: ClipperPath[], keep: 'part' | 'hole', topZ: number, bottomZ: number): InlayCuts['cuts'] {
  const regions = regionsForPaths(area)
  const outers = regions.map(({ outer }) => outer)
  const islands = regions.flatMap((region) => region.islands)
  const [inside, outside] = keep === 'part' ? [islands, outers] : [outers, islands]
  const shapes = (role: CutShape['operation'], outlines: Point[][]) => outlines.map((points): CutShape => ({ operation: role, points }))
  const cuts = [
    ...(inside.length > 0 ? [derivedCut(project, operation, 'edge_route_inside', shapes('subtract', inside), topZ, bottomZ)] : []),
    ...(outside.length > 0 ? [derivedCut(project, operation, 'edge_route_outside', shapes('add', outside), topZ, bottomZ)] : []),
  ]
  // The islands first, while the board still holds everything around them.
  return keep === 'part' ? cuts : cuts.reverse()
}

/** Rings that reach from the wall to the area the end mill cleared. */
function cutWallRings(params: {
  project: Project
  operation: Operation
  walls: ClipperPath[]
  cleared: ClipperPath[]
  stepover: number
  z: number
  safeZ: number
  moves: ToolpathMove[]
  position: ToolpathPoint | null
}): ToolpathPoint | null {
  const { project, operation, walls, cleared, stepover, z, safeZ, moves } = params
  let position = params.position
  const tolerance = outlineTolerance(project)
  const reached = offsetArea(project, cleared, -stepover * 0.05)
  // Each ring starts from the wall: offsetting the last ring again would add points every time.
  for (let ring = tidyArea(walls, tolerance), index = 0; ring.length > 0; ring = tidyArea(offsetArea(project, walls, -stepover * (index += 1)), tolerance)) {
    const loops = applyContourDirection(ring.map((path) => fromClipperPath(path)), operation.cutDirection ?? 'conventional')
      .filter((points) => points.length >= 3)
      .map((points) => ({ points, closed: true }))
    // The first ring makes the wall, so it is always cut whole.
    const pieces = index === 0 ? loops : splitGuideFragmentsOutside(loops, reached)
    if (pieces.length === 0) break
    for (const { points, closed } of pieces) {
      const route = closed ? [...points, points[0]] : points
      position = pushRapidAndPlunge(moves, retractToSafe(moves, position, safeZ), { ...route[0], z }, safeZ)
      for (const { x, y } of route.slice(1)) {
        const to: ToolpathPoint = { x, y, z }
        moves.push({ kind: 'cut', from: position, to })
        position = to
      }
    }
  }
  return retractToSafe(moves, position, safeZ)
}

export function generateInlayToolpath(project: Project, operation: Operation): ToolpathResult {
  const planned = planInlay(project, operation)
  if ('warning' in planned) return refusal(operation, planned.warning)
  const carve = planVCarve(project, operation, planned.value)
  if ('warning' in carve) return refusal(operation, carve.warning)
  const { tool, settings } = planned.value
  const { topZ, outlineDepth, depth, slope } = carve.value
  const stepover = operation.stepover * tool.diameter
  if (!(stepover > 0)) return refusal(operation, { code: 'contourSpacingPositive' })

  const warnings: ToolpathWarning[] = [...planned.value.notices]
  const depthWarning = checkMaxCutDepthWarning(tool, depth)
  if (depthWarning) warnings.push(depthWarning)
  const clamps = { z: topZ - depth, expansion: tool.radius }
  appendClampBlockedWarnings(warnings, clampsBlockingArea(project, carve.value.opening, clamps))
  const opening = differenceClipperPaths(carve.value.opening, clampKeepOutPaths(project, clamps))

  const mill = siblingTool(project, operation, (other, candidate) => isEndMill(candidate) && other.inlay?.part === settings.part)
  const cleared = mill ? millable(project, flatFloor(project, { ...carve.value, opening }), mill.radius) : []
  const regions = regionsForPaths(opening).flatMap((region) => {
    const sampling = resolveMedialResolution(region)
    if (!sampling) return []
    const resolution = sampling.resolution
    return [{ graph: computeMedialAxis(region, { resolution }), resolution }]
  })

  const safeZ = getOperationSafeZ(project)
  const moves: ToolpathMove[] = []
  let position: ToolpathPoint | null = null
  let previous = 0
  for (const level of vcarvePassDepths(depth, operation.stepdown)) {
    // Above the outline plane the bit reaches past the outline, because the plug narrows towards its face.
    const walls = offsetArea(project, opening, -(level - outlineDepth) * slope)
    const z = topZ - level
    // Before the last pass the rings only have to keep up with the bit's slope: at this
    // spacing the ridges between them reach no higher than the pass before.
    const spacing = level < depth ? Math.max(stepover, 1.8 * (level - previous) * slope) : stepover
    if (cleared.length > 0) {
      position = cutWallRings({ project, operation, walls, cleared, stepover: spacing, z, safeZ, moves, position })
    } else {
      for (const region of regionsForPaths(walls)) {
        position = clearFlatArea({
          region, wallInset: 0, stepover: spacing, z, safeZ, units: project.meta.units,
          direction: operation.cutDirection ?? 'conventional', moves, position,
        })
      }
    }
    const reach = level - outlineDepth
    if (reach > 0) {
      for (const { graph, resolution } of regions) {
        // Wider places are the rings' work; what they reach stops where the skeleton starts to rise.
        const narrow = skeletonShallowerThan(skeletonDeeperThan(graph, Math.max(0, previous - outlineDepth) * slope), reach * slope)
        if (narrow.nodes.length === 0) continue
        position = emitMedialToolpath(narrow, {
          topZ: topZ - outlineDepth,
          maxDepth: reach,
          slope,
          safeZ,
          simplifyTolerance: resolution * 0.25,
          enableChainLinks: true,
          redundancyTolerance: resolution * 0.75,
          debugSource: operation.debugToolpath === true ? 'medial-axis' : undefined,
        }, moves, position)
      }
    }
    previous = level
  }
  retractToSafe(moves, position, safeZ)
  return signCutResult(operation, moves, warnings)
}
