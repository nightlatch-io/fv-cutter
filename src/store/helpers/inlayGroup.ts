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
 * An inlay in the project: a pocket and a plug, each cut by one or two
 * operations that share one set of `InlaySettings`.
 */

import { selectToolForOperation } from '../../engine/operations/toolSelection'
import { targetAllowedInSetup } from '../../engine/setupTargets'
import { uniqueName } from '../../import'
import { getFeatureGeometryBounds } from '../../text'
import { defaultTool, getStockBounds } from '../../types/project'
import type { FeatureInstance, InlayPart, InlaySettings, InlayStyle, Matrix2D, Operation, OperationTarget, Project, Tool, ToolType } from '../../types/project'
import type { ToolLibraryEntry } from '../../toolLibrary'
import { convertLength } from '../../utils/units'
import { nextUniqueGeneratedId } from './ids'
import { mirrorDelta, moveDelta, multiplyMatrix } from './instanceTransforms'
import { defaultOperationForTarget, isOperationTargetValid } from './operationDefaults'
import { projectType } from './projectType'
import { resolvedProjectFeatures } from './resolveFeatures'

type Bounds = ReturnType<typeof getFeatureGeometryBounds>

/** A V-bit covers flat areas with narrow rings only, or its point leaves ridges. */
export const INLAY_V_BIT_STEPOVER = 0.05
/** Clear positions to try on each side of the artwork before giving up on the board. */
const PLACEMENT_STEPS = 12

function unionBounds(all: Bounds[]): Bounds {
  return {
    minX: Math.min(...all.map((b) => b.minX)),
    maxX: Math.max(...all.map((b) => b.maxX)),
    minY: Math.min(...all.map((b) => b.minY)),
    maxY: Math.max(...all.map((b) => b.maxY)),
  }
}

/** Where the plug goes: the nearest free spot on the board, or right of the artwork when there is none. */
function plugOffset(project: Project, artwork: Bounds, margin: number): { dx: number; dy: number } {
  const stock = getStockBounds(project.stock)
  const others = resolvedProjectFeatures(project).filter(({ visible }) => visible).map(getFeatureGeometryBounds)
  const stepX = artwork.maxX - artwork.minX + 2 * margin
  const stepY = artwork.maxY - artwork.minY + 2 * margin
  const free = ({ dx, dy }: { dx: number; dy: number }) => {
    const spot = {
      minX: artwork.minX + dx - margin, maxX: artwork.maxX + dx + margin,
      minY: artwork.minY + dy - margin, maxY: artwork.maxY + dy + margin,
    }
    return spot.minX >= stock.minX && spot.maxX <= stock.maxX && spot.minY >= stock.minY && spot.maxY <= stock.maxY
      && others.every((b) => b.minX >= spot.maxX - margin || b.maxX <= spot.minX + margin
        || b.minY >= spot.maxY - margin || b.maxY <= spot.minY + margin)
  }
  for (let step = 1; step <= PLACEMENT_STEPS; step += 1) {
    for (const [x, y] of [[1, 0], [-1, 0], [0, -1], [0, 1]]) {
      const offset = { dx: x * step * stepX, dy: y * step * stepY }
      if (free(offset)) return offset
    }
  }
  return { dx: Math.max(stepX, stock.maxX - artwork.minX + margin), dy: 0 }
}

/** Starting sizes that fit the board and, for a V-carve inlay, the V-bit. */
function startingSettings(project: Project, style: InlayStyle, tools: Tool[]): Omit<InlaySettings, 'groupId' | 'part'> {
  const { units } = project.meta
  const sizes = { pocketDepth: 5, plugDepth: 4, surfaceGap: 2, margin: 5, fitGap: 0.1 }
  const deepest = style === 'v_carve' ? sizes.plugDepth + sizes.surfaceGap : sizes.pocketDepth
  const limits = [convertLength(project.stock.thickness, units, 'mm') / 2]
  for (const tool of tools) {
    if (tool.maxCutDepth > 0) limits.push(convertLength(tool.maxCutDepth, tool.units, 'mm'))
    if (tool.type === 'v_bit' && tool.vBitAngle) {
      limits.push(convertLength(tool.diameter / 2, tool.units, 'mm') / Math.tan((tool.vBitAngle * Math.PI) / 360))
    }
  }
  const scale = Math.min(1, ...limits.filter((limit) => limit > 0).map((limit) => limit / deepest))
  const digits = units === 'inch' ? 1e3 : 1e2
  const size = (mm: number) => Math.max(1, Math.floor(convertLength(mm, 'mm', units) * digits + 1e-6)) / digits
  return {
    style,
    pocketDepth: size(sizes.pocketDepth * scale),
    plugDepth: size((style === 'v_carve' ? sizes.plugDepth : sizes.pocketDepth) * scale),
    surfaceGap: size(sizes.surfaceGap * scale),
    margin: size(sizes.margin),
    fitGap: size(sizes.fitGap),
  }
}

export function buildInlay(
  project: Project,
  target: OperationTarget,
  style: InlayStyle,
  libraryTools: ToolLibraryEntry[],
): { project: Project; operationId: string } | null {
  if (projectType(project) === 'plasma' || target.source !== 'features'
    || !isOperationTargetValid(project, 'inlay', target)
    || !targetAllowedInSetup(project, target, project.activeSetupId, 'inlay')) return null

  const tools = [...project.tools]
  const pickTool = (type: ToolType): { tool: Tool; toolRef: string | null } => {
    const fits = (tool: { type: ToolType }) => tool.type === type
    const selection = selectToolForOperation({ ...project, tools: tools.filter(fits) }, type === 'v_bit' ? 'inlay' : 'pocket', target, libraryTools.filter(fits))
    if (selection?.source === 'existing') {
      const tool = tools.find(({ id }) => id === selection.toolId)
      if (tool) return { tool, toolRef: tool.id }
    }
    if (selection?.source === 'import') {
      const tool: Tool = { ...selection.tool, id: nextUniqueGeneratedId({ ...project, tools }, 't') }
      tools.push(tool)
      return { tool, toolRef: tool.id }
    }
    return { tool: defaultTool(project.meta.units, 1), toolRef: null }
  }
  const cutters = (style === 'v_carve' ? ['flat_endmill', 'v_bit'] as const : ['flat_endmill'] as const)
    .map((type) => ({ type, ...pickTool(type) }))

  const settings = startingSettings(project, style, cutters.map(({ tool }) => tool))
  const ids = new Set(target.featureIds)
  const artwork = unionBounds(resolvedProjectFeatures(project).filter(({ id }) => ids.has(id)).map(getFeatureGeometryBounds))
  const { dx, dy } = plugOffset(project, artwork, settings.margin)
  const centre = (artwork.minX + artwork.maxX) / 2
  const place: Matrix2D = style === 'v_carve'
    ? multiplyMatrix(moveDelta(dx, dy), mirrorDelta({ x: centre, y: artwork.minY }, { x: centre, y: artwork.minY + 1 }))
    : moveDelta(dx, dy)

  const names = project.features.map(({ name }) => name)
  const next: Project = { ...project, tools, features: [...project.features], operations: [...project.operations] }
  const copies = project.features.filter(({ id }) => ids.has(id)).map((source) => {
    const name = uniqueName(`${source.name} plug`, names)
    names.push(name)
    const copy: FeatureInstance = {
      ...source,
      id: nextUniqueGeneratedId(next, 'f'),
      name,
      transform: multiplyMatrix(place, source.transform),
      constraints: [],
      visible: true,
      locked: false,
    }
    next.features.push(copy)
    // A folder lists its own features; only a loose copy needs a tree entry.
    if (copy.folderId === null) next.featureTree = [...next.featureTree, { type: 'feature', featureId: copy.id }]
    return copy.id
  })

  const groupId = uniqueName('inlay', project.operations.flatMap(({ inlay }) => (inlay ? [inlay.groupId] : [])))
  const operationNames = project.operations.map(({ name }) => name)
  const added: Operation[] = []
  for (const part of ['pocket', 'plug'] satisfies InlayPart[]) {
    for (const { type, tool, toolRef } of cutters) {
      const cut = style === 'straight' ? '' : type === 'v_bit' ? ' walls' : ' clearing'
      const name = uniqueName(`${style === 'straight' ? 'Straight inlay' : 'Inlay'} ${part}${cut}`, operationNames)
      operationNames.push(name)
      const defaults = defaultOperationForTarget(
        next, 'inlay', type === 'v_bit' ? 'finish' : 'rough',
        part === 'pocket' ? target : { source: 'features', featureIds: copies },
        next.operations.length, { tool, toolRef },
      )
      const operation: Operation = {
        ...defaults,
        id: nextUniqueGeneratedId(next, 'op'),
        name,
        ...(type === 'v_bit' ? { stepover: Math.min(defaults.stepover, INLAY_V_BIT_STEPOVER) } : {}),
        inlay: { ...settings, groupId, part },
      }
      next.operations.push(operation)
      added.push(operation)
    }
  }
  return { project: next, operationId: added[0].id }
}

/**
 * Copies an edit of one inlay operation to the others: the sizes to the whole
 * group, the target to the cuts of the same part.
 */
export function withInlayGroupInStep(operations: Operation[], before: Operation, after: Operation): Operation[] {
  const { inlay } = after
  if (after.kind !== 'inlay' || !inlay || (inlay === before.inlay && after.target === before.target)) return operations
  return operations.map((operation) => {
    if (operation.id === after.id || operation.kind !== 'inlay' || operation.inlay?.groupId !== inlay.groupId) return operation
    const { part } = operation.inlay
    return { ...operation, inlay: { ...inlay, part }, ...(part === inlay.part ? { target: after.target } : {}) }
  })
}
